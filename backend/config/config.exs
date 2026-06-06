# This file is responsible for configuring your application
# and its dependencies with the aid of the Config module.
#
# This configuration file is loaded before any dependency and
# is restricted to this project.

# General application configuration
import Config

config :payroll,
  ecto_repos: [Payroll.Repo],
  generators: [timestamp_type: :utc_datetime]

# Configure the endpoint
config :payroll, PayrollWeb.Endpoint,
  url: [host: "localhost"],
  adapter: Bandit.PhoenixAdapter,
  render_errors: [
    formats: [json: PayrollWeb.ErrorJSON],
    layout: false
  ],
  pubsub_server: Payroll.PubSub,
  live_view: [signing_salt: "UjVLgXgL"]

# Configure Elixir's Logger
config :logger, :default_formatter,
  format: "$time $metadata[$level] $message\n",
  metadata: [:request_id]

# Use Jason for JSON parsing in Phoenix
config :phoenix, :json_library, Jason

# ── THN (ATS) module config ─────────────────────────────────────────
# The thnindia backend lives under lib/thn/ and lib/thn_web/ since
# Phase 2 of the merge. It uses the `:thn` application key for its own
# settings (Guardian JWT, Twilio reuse, OTP bypass, file uploads,
# Anthropic JD-parser). Runtime values come from runtime.exs.
config :thn, ecto_repos: [Payroll.Repo]

config :thn, Thn.Guardian,
  issuer: "thn",
  # Replaced by GUARDIAN_SECRET_KEY at runtime in prod. Dev default
  # below is safe to commit (rotated on every deploy via env).
  secret_key: "DEV_GUARDIAN_SECRET_DO_NOT_USE_IN_PROD"

config :thn, :twilio,
  account_sid: nil,
  auth_token: nil,
  from_number: nil

config :thn, :otp_bypass_phones, []
config :thn, :otp_bypass_code, nil

config :thn, :uploads,
  storage: :local,
  local_dir: "priv/static/uploads/thn",
  public_url_prefix: "/uploads/thn"

# Rate limiter used by ThnWeb.Plugs.RateLimit (apply-started + parse-jd
# per-route limits in the THN router).
config :hammer,
  backend:
    {Hammer.Backend.ETS,
     [expiry_ms: 86_400_000, cleanup_interval_ms: 600_000]}

# Sentry — gated by SENTRY_DSN at runtime. Without a DSN, Sentry
# silently no-ops.
config :sentry,
  enable_source_code_context: true,
  root_source_code_paths: [File.cwd!()],
  before_send: {Thn.SentryScrubber, :scrub}

# Import environment specific config. This must remain at the bottom
# of this file so it overrides the configuration defined above.
import_config "#{config_env()}.exs"
