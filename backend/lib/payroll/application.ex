defmodule Payroll.Application do
  # See https://hexdocs.pm/elixir/Application.html
  # for more information on OTP Applications
  @moduledoc false

  use Application

  @impl true
  def start(_type, _args) do
    children = [
      PayrollWeb.Telemetry,
      Payroll.Repo,
      {DNSCluster, query: Application.get_env(:payroll, :dns_cluster_query) || :ignore},
      {Phoenix.PubSub, name: Payroll.PubSub},
      # Start a worker by calling: Payroll.Worker.start_link(arg)
      # {Payroll.Worker, arg},
      # Start to serve requests, typically the last entry
      PayrollWeb.Endpoint
    ]

    # See https://hexdocs.pm/elixir/Supervisor.html
    # for other strategies and supported options
    opts = [strategy: :one_for_one, name: Payroll.Supervisor]
    Supervisor.start_link(children, opts)
  end

  # Tell Phoenix to update the endpoint configuration
  # whenever the application is updated.
  @impl true
  def config_change(changed, _new, removed) do
    PayrollWeb.Endpoint.config_change(changed, removed)
    :ok
  end
end
