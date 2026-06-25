defmodule Payroll.MixProject do
  use Mix.Project

  def project do
    [
      app: :payroll,
      version: "0.1.0",
      elixir: "~> 1.15",
      elixirc_paths: elixirc_paths(Mix.env()),
      start_permanent: Mix.env() == :prod,
      aliases: aliases(),
      deps: deps(),
      listeners: [Phoenix.CodeReloader]
    ]
  end

  # Configuration for the OTP application.
  #
  # Type `mix help compile.app` for more information.
  def application do
    [
      mod: {Payroll.Application, []},
      # :inets + :ssl required by Thn.Sms (uses :httpc to call Twilio).
      # Phase 5 will consolidate onto Payroll.Notifications.deliver/2 and
      # these can be dropped, but for now both call paths coexist.
      extra_applications: [:logger, :runtime_tools, :inets, :ssl]
    ]
  end

  def cli do
    [
      preferred_envs: [precommit: :test]
    ]
  end

  # Specifies which paths to compile per environment.
  defp elixirc_paths(:test), do: ["lib", "test/support"]
  defp elixirc_paths(_), do: ["lib"]

  # Specifies your project dependencies.
  #
  # Type `mix help deps` for examples and options.
  defp deps do
    [
      {:phoenix, "~> 1.8.5"},
      {:phoenix_ecto, "~> 4.5"},
      {:ecto_sql, "~> 3.13"},
      {:postgrex, ">= 0.0.0"},
      {:phoenix_live_dashboard, "~> 0.8.3"},
      {:telemetry_metrics, "~> 1.0"},
      {:telemetry_poller, "~> 1.0"},
      {:jason, "~> 1.2"},
      {:dns_cluster, "~> 0.2.0"},
      {:bandit, "~> 1.5"},
      {:pbkdf2_elixir, "~> 2.2"},
      {:corsica, "~> 2.1"},
      {:req, "~> 0.5"},
      # finch 0.20+ uses :ets `{:write_concurrency, :auto}` which is
      # OTP 25+ only. Droplet runs OTP 24 (Erlang 12.2.1). Pin with
      # override so transitive deps (sentry, swoosh, ...) can't pull
      # a newer version. Phase 5 / OTP upgrade can lift this later.
      {:finch, "~> 0.18.0", override: true},
      {:castore, "~> 1.0"},
      # ── THN / ATS deps (Phase 2 merge of tryamigo/thnindia) ────────
      # Guardian: JWT auth for /api/ats/* routes (payroll's own routes
      # still use Phoenix.Token under /api/v1/*). jose pin matches THN's
      # original mix.lock — verified compatible with OTP 24 on prod.
      {:guardian, "~> 2.3"},
      # jose 1.11.9+ requires OTP 26+ (uses `dynamic()` type unsupported
      # on this droplet's OTP 24). 1.11.5 is the last version that compiles
      # cleanly on OTP 24; pinned exactly because Guardian transitively
      # depends on jose and would otherwise pull newer.
      {:jose, "== 1.11.5", override: true},
      {:hammer, "~> 6.2"},
      {:html_sanitize_ex, "~> 1.4"},
      {:slugify, "~> 1.3"},
      {:gettext, "~> 0.26"},
      # Swoosh + Sentry pulled in by the ported THN code; minimal config.
      {:swoosh, "~> 1.16"},
      {:sentry, "~> 10.8"},
      {:hackney, "~> 1.20"},
      {:ex_aws, "~> 2.5"},
      {:ex_aws_s3, "~> 2.5"},
      {:sweet_xml, "~> 0.7"}
    ]
  end

  # Aliases are shortcuts or tasks specific to the current project.
  # For example, to install project dependencies and perform other setup tasks, run:
  #
  #     $ mix setup
  #
  # See the documentation for `Mix` for more info on aliases.
  defp aliases do
    [
      setup: ["deps.get", "ecto.setup"],
      "ecto.setup": ["ecto.create", "ecto.migrate", "run priv/repo/seeds.exs"],
      "ecto.reset": ["ecto.drop", "ecto.setup"],
      test: ["ecto.create --quiet", "ecto.migrate --quiet", "test"],
      precommit: ["compile --warnings-as-errors", "deps.unlock --unused", "format", "test"]
    ]
  end
end
