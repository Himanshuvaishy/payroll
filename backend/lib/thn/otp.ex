defmodule Thn.Otp do
  @moduledoc """
  OTP generation, hashing, verification, rate limiting for phone login.
  Mirrors TSH's pattern. Bypass list comes from `config :thn, :otp_bypass_phones`.
  """
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.{Sms, Accounts}
  alias Thn.Otp.Code

  @ttl_seconds 600
  @per_phone_recent_seconds 20
  @per_phone_hourly_max 50

  defp bypass_phones, do: Application.get_env(:thn, :otp_bypass_phones, [])
  defp bypass_code, do: Application.get_env(:thn, :otp_bypass_code)

  @doc """
  Request an OTP for a phone. Always returns :ok unless rate-limited.
  For unknown phones we still send (signup flow) — `allow_unregistered` default true.
  """
  def request_otp(phone, opts \\ []) do
    phone = Accounts.normalize_phone(phone)
    allow_unregistered = Keyword.get(opts, :allow_unregistered, true)

    is_bypass = phone in bypass_phones()

    cond do
      !allow_unregistered and Accounts.find_user_by_phone(phone) == nil ->
        require Logger
        Logger.info("OTP requested for unregistered phone: #{phone}")
        :ok

      true ->
        require Logger
        if is_bypass, do: Logger.info("[OTP bypass] bypass code accepted for #{phone}")

        case rate_limit(phone) do
          :ok ->
            # Always try to send a real SMS (so bypass numbers still get the
            # code on their phone for end-to-end testing). For bypass numbers
            # we mask any Twilio failure with :ok because the bypass code is
            # still valid regardless.
            case generate_and_send(phone) do
              :ok -> :ok
              {:error, reason} when is_bypass ->
                Logger.warning("[OTP bypass] Twilio failed for #{phone} (#{inspect(reason)}); bypass code still works.")
                :ok
              {:error, _} = err -> err
            end

          {:error, :too_soon} when is_bypass ->
            # Bypass numbers always succeed even when rate-limited — the
            # bypass code stays valid regardless.
            :ok

          {:error, reason} ->
            {:error, reason}
        end
    end
  end

  @doc """
  Verify the OTP. Returns {:ok, %{phone: phone, user: user_or_nil}} or {:error, :invalid}.
  user is nil if no user exists for this phone yet (signup case — caller creates one).
  """
  def verify_otp(phone, code) do
    phone = Accounts.normalize_phone(phone)
    code = code |> to_string() |> String.replace(~r/\D/, "") |> String.trim()

    bc = bypass_code()

    cond do
      is_binary(bc) and code == bc and phone in bypass_phones() ->
        {:ok, %{phone: phone, user: Accounts.find_user_by_phone(phone)}}

      true ->
        verify_otp_real(phone, code)
    end
  end

  defp verify_otp_real(phone, code) do
    case find_matching_active(phone, code) do
      nil ->
        {:error, :invalid}

      %Code{} ->
        now = DateTime.utc_now() |> DateTime.truncate(:second)

        Repo.update_all(
          from(c in Code,
            where: c.phone == ^phone and is_nil(c.consumed_at) and c.expires_at > ^now
          ),
          set: [consumed_at: now]
        )

        {:ok, %{phone: phone, user: Accounts.find_user_by_phone(phone)}}
    end
  end

  defp generate_and_send(phone) do
    code = generate_code()

    expires_at =
      DateTime.utc_now() |> DateTime.add(@ttl_seconds, :second) |> DateTime.truncate(:second)

    %Code{}
    |> Code.changeset(%{
      phone: phone,
      code_hash: Pbkdf2.hash_pwd_salt(code),
      expires_at: expires_at,
      purpose: "login"
    })
    |> Repo.insert!()

    body = "Your THN India verification code is #{code}. Expires in 10 minutes."

    case Sms.send(phone, body) do
      {:ok, _} ->
        :ok

      {:error, reason} ->
        require Logger
        Logger.error("Twilio send failed for #{phone}: #{inspect(reason)}")
        {:error, :sms_failed}
    end
  end

  defp generate_code do
    :crypto.strong_rand_bytes(4)
    |> :binary.decode_unsigned()
    |> rem(1_000_000)
    |> Integer.to_string()
    |> String.pad_leading(6, "0")
  end

  defp find_matching_active(phone, code) do
    now = DateTime.utc_now()

    Repo.all(
      from c in Code,
        where: c.phone == ^phone and c.expires_at > ^now and is_nil(c.consumed_at),
        order_by: [desc: c.inserted_at]
    )
    |> Enum.find(fn c -> Pbkdf2.verify_pass(code, c.code_hash) end)
  end

  defp rate_limit(phone) do
    now = DateTime.utc_now()
    recent_cutoff = DateTime.add(now, -@per_phone_recent_seconds, :second)
    hourly_cutoff = DateTime.add(now, -3600, :second)

    recent_count =
      Repo.one(
        from c in Code,
          where: c.phone == ^phone and c.inserted_at > ^recent_cutoff,
          select: count(c.id)
      )

    hourly_count =
      Repo.one(
        from c in Code,
          where: c.phone == ^phone and c.inserted_at > ^hourly_cutoff,
          select: count(c.id)
      )

    cond do
      recent_count > 0 -> {:error, :too_soon}
      hourly_count >= @per_phone_hourly_max -> {:error, :too_many}
      true -> :ok
    end
  end
end
