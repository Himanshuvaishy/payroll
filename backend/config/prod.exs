import Config

# Note: force_ssl is intentionally OFF until we put nginx + certbot in front.
# Re-enable here once HTTPS is available.

config :logger, level: :info

# Runtime production configuration, including reading of environment
# variables, is done in config/runtime.exs.
