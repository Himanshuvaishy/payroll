defmodule Payroll.Accounts.OtpStore do
  @moduledoc """
  In-memory OTP store for phone-based passwordless login.

  Codes are 6 digits, expire after 5 minutes, allow up to 5 verify attempts.
  Backed by ETS — data is wiped on restart, which is acceptable for short-lived OTPs.
  """

  use GenServer

  @table :payroll_otp_store
  @ttl_seconds 300
  @max_attempts 5
  @resend_cooldown_seconds 30

  # ----- Public API -----

  def start_link(_opts) do
    GenServer.start_link(__MODULE__, :ok, name: __MODULE__)
  end

  @doc """
  Issue a new OTP for the given phone. Returns `{:ok, code}` or `{:error, :rate_limited}`.
  Optional `payload` is stored alongside and returned by `verify/2` on success.
  """
  def request(phone, payload \\ nil) when is_binary(phone) do
    GenServer.call(__MODULE__, {:request, phone, payload})
  end

  @doc """
  Verify a code for a phone. Returns `{:ok, payload}` or `{:error, reason}`.
  Consumed on success; on failure attempts counter is incremented.
  """
  def verify(phone, code) when is_binary(phone) and is_binary(code) do
    GenServer.call(__MODULE__, {:verify, phone, String.trim(code)})
  end

  @doc """
  Like verify/2 but does NOT consume the OTP on success — the entry stays
  valid (with a fresh attempts counter so a successful peek doesn't trip the
  attempt limit) until either verify/2 consumes it or it expires. Used by
  flows that verify, then come back to consume on a second call (e.g. inline
  auto-signup that needs name + company collected after phone verification).
  """
  def peek(phone, code) when is_binary(phone) and is_binary(code) do
    GenServer.call(__MODULE__, {:peek, phone, String.trim(code)})
  end

  # ----- GenServer callbacks -----

  @impl true
  def init(:ok) do
    :ets.new(@table, [:named_table, :set, :protected, read_concurrency: true])
    :timer.send_interval(60_000, :sweep)
    {:ok, %{}}
  end

  @impl true
  def handle_call({:request, phone, payload}, _from, state) do
    now = System.system_time(:second)

    case :ets.lookup(@table, phone) do
      [{^phone, _code, _exp, _att, last_sent, _pl}]
      when now - last_sent < @resend_cooldown_seconds ->
        {:reply, {:error, :rate_limited}, state}

      _ ->
        code = generate_code()
        exp = now + @ttl_seconds
        :ets.insert(@table, {phone, code, exp, 0, now, payload})
        {:reply, {:ok, code}, state}
    end
  end

  def handle_call({:peek, phone, code}, _from, state) do
    now = System.system_time(:second)

    case :ets.lookup(@table, phone) do
      [] ->
        {:reply, {:error, :not_found}, state}

      [{^phone, _code, exp, _att, _ls, _pl}] when exp < now ->
        :ets.delete(@table, phone)
        {:reply, {:error, :expired}, state}

      [{^phone, _code, _exp, att, _ls, _pl}] when att >= @max_attempts ->
        :ets.delete(@table, phone)
        {:reply, {:error, :too_many_attempts}, state}

      [{^phone, stored, exp, att, ls, payload}] ->
        if Plug.Crypto.secure_compare(stored, code) do
          # don't consume — leave entry intact for a follow-up verify/2
          {:reply, {:ok, payload}, state}
        else
          :ets.insert(@table, {phone, stored, exp, att + 1, ls, payload})
          {:reply, {:error, :invalid}, state}
        end
    end
  end

  def handle_call({:verify, phone, code}, _from, state) do
    now = System.system_time(:second)

    case :ets.lookup(@table, phone) do
      [] ->
        {:reply, {:error, :not_found}, state}

      [{^phone, _code, exp, _att, _ls, _pl}] when exp < now ->
        :ets.delete(@table, phone)
        {:reply, {:error, :expired}, state}

      [{^phone, _code, _exp, att, _ls, _pl}] when att >= @max_attempts ->
        :ets.delete(@table, phone)
        {:reply, {:error, :too_many_attempts}, state}

      [{^phone, stored, exp, att, ls, payload}] ->
        if Plug.Crypto.secure_compare(stored, code) do
          :ets.delete(@table, phone)
          {:reply, {:ok, payload}, state}
        else
          :ets.insert(@table, {phone, stored, exp, att + 1, ls, payload})
          {:reply, {:error, :invalid}, state}
        end
    end
  end

  @impl true
  def handle_info(:sweep, state) do
    now = System.system_time(:second)

    :ets.foldl(
      fn {phone, _c, exp, _a, _ls, _pl}, _ ->
        if exp < now, do: :ets.delete(@table, phone)
        nil
      end,
      nil,
      @table
    )

    {:noreply, state}
  end

  defp generate_code do
    :rand.uniform(1_000_000) - 1
    |> Integer.to_string()
    |> String.pad_leading(6, "0")
  end
end
