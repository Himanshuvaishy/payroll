defmodule Thn.Auth.Pipeline do
  use Guardian.Plug.Pipeline,
    otp_app: :thn,
    module: Thn.Guardian,
    error_handler: Thn.Auth.ErrorHandler

  plug Guardian.Plug.VerifyHeader, scheme: "Bearer"
  plug Guardian.Plug.LoadResource, allow_blank: true
end
