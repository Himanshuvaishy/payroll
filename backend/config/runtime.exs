import Config

# config/runtime.exs is executed for all environments, including
# during releases. It is executed after compilation and before the
# system starts, so it is typically used to load production configuration
# and secrets from environment variables or elsewhere. Do not define
# any compile-time configuration in here, as it won't be applied.
# The block below contains prod specific runtime configuration.

# ## Using releases
#
# If you use `mix release`, you need to explicitly enable the server
# by passing the PHX_SERVER=true when you start it:
#
#     PHX_SERVER=true bin/payroll start
#
# Alternatively, you can use `mix phx.gen.release` to generate a `bin/server`
# script that automatically sets the env var above.
if System.get_env("PHX_SERVER") do
  config :payroll, PayrollWeb.Endpoint, server: true
end

# DATABASE_URL is required in every environment except :test.
# DigitalOcean managed Postgres requires SSL, so we always enable it
# unless DATABASE_SSL=false is explicitly set.
if config_env() != :test do
  database_url =
    System.get_env("DATABASE_URL") ||
      raise """
      environment variable DATABASE_URL is missing.
      Example (DigitalOcean managed PG):
        ecto://doadmin:PASS@YOUR-CLUSTER-do-user-XXXXXXX-0.m.db.ondigitalocean.com:25060/payroll?ssl=true
      """

  ssl_enabled? = System.get_env("DATABASE_SSL", "true") == "true"

  ssl_opts =
    if ssl_enabled? do
      # DigitalOcean uses a Let's Encrypt cert chain; verify_none keeps setup simple.
      # For stricter prod, download the CA cert from DO and switch to verify_peer.
      [verify: :verify_none]
    else
      false
    end

  config :payroll, Payroll.Repo,
    url: database_url,
    ssl: ssl_enabled?,
    ssl_opts: ssl_opts,
    pool_size: String.to_integer(System.get_env("POOL_SIZE") || "10"),
    socket_options: if(System.get_env("ECTO_IPV6") in ~w(true 1), do: [:inet6], else: [])
end

config :payroll, PayrollWeb.Endpoint,
  http: [port: String.to_integer(System.get_env("PORT", "4100"))]

if config_env() == :prod do

  # The secret key base is used to sign/encrypt cookies and other secrets.
  # A default value is used in config/dev.exs and config/test.exs but you
  # want to use a different value for prod and you most likely don't want
  # to check this value into version control, so we use an environment
  # variable instead.
  secret_key_base =
    System.get_env("SECRET_KEY_BASE") ||
      raise """
      environment variable SECRET_KEY_BASE is missing.
      You can generate one by calling: mix phx.gen.secret
      """

  host = System.get_env("PHX_HOST") || "example.com"

  config :payroll, :dns_cluster_query, System.get_env("DNS_CLUSTER_QUERY")

  scheme = System.get_env("PHX_SCHEME", "http")

  url_port =
    case System.get_env("PHX_URL_PORT") do
      nil -> String.to_integer(System.get_env("PORT", "4000"))
      v -> String.to_integer(v)
    end

  config :payroll, PayrollWeb.Endpoint,
    url: [host: host, port: url_port, scheme: scheme],
    http: [ip: {0, 0, 0, 0, 0, 0, 0, 0}],
    secret_key_base: secret_key_base

  # ## SSL Support
  #
  # To get SSL working, you will need to add the `https` key
  # to your endpoint configuration:
  #
  #     config :payroll, PayrollWeb.Endpoint,
  #       https: [
  #         ...,
  #         port: 443,
  #         cipher_suite: :strong,
  #         keyfile: System.get_env("SOME_APP_SSL_KEY_PATH"),
  #         certfile: System.get_env("SOME_APP_SSL_CERT_PATH")
  #       ]
  #
  # The `cipher_suite` is set to `:strong` to support only the
  # latest and more secure SSL ciphers. This means old browsers
  # and clients may not be supported. You can set it to
  # `:compatible` for wider support.
  #
  # `:keyfile` and `:certfile` expect an absolute path to the key
  # and cert in disk or a relative path inside priv, for example
  # "priv/ssl/server.key". For all supported SSL configuration
  # options, see https://hexdocs.pm/plug/Plug.SSL.html#configure/1
  #
  # We also recommend setting `force_ssl` in your config/prod.exs,
  # ensuring no data is ever sent via http, always redirecting to https:
  #
  #     config :payroll, PayrollWeb.Endpoint,
  #       force_ssl: [hsts: true]
  #
  # Check `Plug.SSL` for all available options in `force_ssl`.
end

# ── THN runtime overrides (Phase 2 merge) ──────────────────────────
# All `:thn` keys originate from config/config.exs as dev defaults.
# In prod we replace them with values from backend.env so Guardian /
# Twilio / Sentry / Anthropic credentials never live in git.
if config_env() == :prod do
  guardian_secret =
    System.get_env("GUARDIAN_SECRET_KEY") ||
      raise """
      environment variable GUARDIAN_SECRET_KEY is missing.
      Generate one with: openssl rand -hex 32
      """

  config :thn, Thn.Guardian,
    issuer: "thn",
    secret_key: guardian_secret

  # Reuse payroll's existing Twilio credentials — both call paths
  # (Thn.Sms via :httpc and Payroll.Notifications via Req) hit the
  # same Twilio account. Phase 5 collapses to one path.
  config :thn, :twilio,
    account_sid: System.get_env("TWILIO_ACCOUNT_SID"),
    auth_token: System.get_env("TWILIO_AUTH_TOKEN"),
    from_number: System.get_env("TWILIO_FROM_NUMBER")

  # Comma-separated list of phones that always pass OTP with the
  # bypass code (used for app-store reviewers + e2e tests).
  bypass_phones =
    (System.get_env("OTP_BYPASS_PHONES") || "")
    |> String.split(",", trim: true)
    |> Enum.map(&String.trim/1)
    |> Enum.reject(&(&1 == ""))

  config :thn, :otp_bypass_phones, bypass_phones
  config :thn, :otp_bypass_code, System.get_env("OTP_BYPASS_CODE")

  # Sentry is opt-in via DSN. ANTHROPIC_API_KEY is read directly via
  # System.get_env/1 inside Thn.Anthropic — no config key needed,
  # just ensure the env var is set when the JD-parser feature is
  # used.
  if dsn = System.get_env("SENTRY_DSN") do
    config :sentry, dsn: dsn, environment_name: "prod"
  end
end

# DigitalOcean Spaces (S3-compatible) — selfies bucket.
# Without these env vars, save_selfie/3 falls back to local disk.
if spaces_bucket = System.get_env("SPACES_BUCKET") do
  spaces_region = System.get_env("SPACES_REGION") || "blr1"

  config :ex_aws,
    access_key_id: System.get_env("SPACES_KEY"),
    secret_access_key: System.get_env("SPACES_SECRET"),
    region: spaces_region

  config :ex_aws, :s3,
    scheme: "https://",
    host: "#{spaces_region}.digitaloceanspaces.com",
    region: spaces_region

  config :payroll, :spaces,
    bucket: spaces_bucket,
    region: spaces_region,
    public_base: "https://#{spaces_bucket}.#{spaces_region}.digitaloceanspaces.com"
end
