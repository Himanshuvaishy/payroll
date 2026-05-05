import Config

# Database is configured in config/runtime.exs via DATABASE_URL.
# This keeps the password out of source control.

config :payroll, PayrollWeb.Endpoint,
  http: [ip: {127, 0, 0, 1}, port: 4100],
  check_origin: false,
  code_reloader: true,
  debug_errors: true,
  secret_key_base: "FWzyp+NwGrfdiTgjuwa+mLtVBe2MbiQlfgRA+1cBrQODqUJo65+1ADROWzdxVD/t",
  watchers: []

config :payroll, dev_routes: true

config :logger, :default_formatter, format: "[$level] $message\n"

config :phoenix, :stacktrace_depth, 20
config :phoenix, :plug_init_mode, :runtime
