defmodule PayrollWeb.AuthController do
  use PayrollWeb, :controller
  require Logger

  alias Payroll.{Accounts, Repo}
  alias Payroll.Accounts.OtpStore

  def register(conn, params) do
    company_attrs = Map.take(params, ["company_name", "company_slug"])
    user_attrs = Map.drop(params, ["company_name", "company_slug"])

    email = user_attrs["email"] |> to_string() |> String.trim()
    password = user_attrs["password"] |> to_string()

    phone_taken? =
      case user_attrs["phone"] do
        p when is_binary(p) and p != "" ->
          normalized = normalize_phone(p)
          normalized != "" and Accounts.get_user_by_phone(normalized) != nil

        _ ->
          false
      end

    cond do
      email == "" ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          errors: %{
            email: ["is required for this signup. To sign up with phone only, use the Phone tab."]
          }
        })

      password == "" ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{errors: %{password: ["is required when signing up with email"]}})

      phone_taken? ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{errors: %{phone: ["is already registered"]}})

      true ->
        do_register(conn, user_attrs, company_attrs)
    end
  end

  defp do_register(conn, user_attrs, company_attrs) do
    Repo.transaction(fn ->
      # Person who creates the company is the OWNER — manages everyone but
      # isn't on payroll themselves (no employee record, no salary, no leave).
      with {:ok, user} <- Accounts.register_user(user_attrs),
           {:ok, company} <-
             Accounts.create_company(%{
               name: company_attrs["company_name"] || "#{user.name}'s Company",
               slug: company_attrs["company_slug"]
             }),
           {:ok, _membership} <- Accounts.add_membership(company.id, user.id, "owner") do
        {user, company}
      else
        {:error, changeset} -> Repo.rollback(changeset)
      end
    end)
    |> case do
      {:ok, {user, company}} ->
        token = Accounts.generate_user_token(user)

        conn
        |> put_status(:created)
        |> json(%{
          token: token,
          user: render_user(user),
          company: render_company(company),
          role: "owner"
        })

      {:error, changeset} ->
        errors = changeset_errors(changeset)

        conn
        |> put_status(:unprocessable_entity)
        |> json(%{errors: errors, message: signup_friendly_message(errors)})
    end
  end

  # Build a single, user-readable message from a changeset error map so the
  # frontend's generic API helper can display it directly. Falls back to a
  # safe generic message for unknown shapes.
  defp signup_friendly_message(errors) when is_map(errors) do
    cond do
      field_has_msg?(errors, :slug, "already been taken") or
          field_has_msg?(errors, :name, "already been taken") ->
        "A company with this name already exists. Please pick a different company name."

      field_has_msg?(errors, :email, "already been taken") ->
        "That email is already registered. Try signing in instead."

      field_has_msg?(errors, :phone, "already been taken") ->
        "That phone number is already registered. Try signing in with OTP instead."

      field_has_msg?(errors, :password, "should be at least") ->
        "Password must be at least 8 characters."

      true ->
        "Couldn't create your account. Please check the details and try again."
    end
  end

  defp signup_friendly_message(_), do: "Couldn't create your account. Please try again."

  defp field_has_msg?(errors, field, needle) do
    case Map.get(errors, field) do
      msgs when is_list(msgs) -> Enum.any?(msgs, &String.contains?(to_string(&1), needle))
      _ -> false
    end
  end

  def login(conn, params) do
    identifier = params["identifier"] || params["email"] || params["phone"]
    password = params["password"]

    cond do
      not is_binary(identifier) or identifier == "" or not is_binary(password) ->
        conn
        |> put_status(:bad_request)
        |> json(%{error: "identifier (email or phone) and password required"})

      true ->
        case Accounts.authenticate_by_identifier(identifier, password) do
          {:ok, user} ->
            # Ex-employees (status != "active" on every employee row, or
            # all memberships revoked) are denied — even if the password
            # is valid. Same response shape as a bad password so the API
            # surface stays simple, but a distinct `error` code lets the
            # frontend show a helpful "your account was deactivated"
            # message instead of "wrong password". Added 2026-06-04.
            if Accounts.user_active?(user) do
              memberships = Accounts.list_user_memberships(user.id)
              token = Accounts.generate_user_token(user)

              json(conn, %{
                token: token,
                user: render_user(user),
                memberships: Enum.map(memberships, &render_membership/1)
              })
            else
              conn
              |> put_status(:unauthorized)
              |> json(%{
                error: "account_disabled",
                message:
                  "Your account is no longer active. Please contact your admin if this is unexpected."
              })
            end

          {:error, _} ->
            conn
            |> put_status(:unauthorized)
            |> json(%{error: "invalid_credentials"})
        end
    end
  end

  # ----- OTP login (phone) -----

  def otp_request(conn, %{"phone" => phone}) when is_binary(phone) do
    normalized = normalize_phone(phone)

    cond do
      normalized == "" ->
        conn |> put_status(:bad_request) |> json(%{error: "phone required"})

      true ->
        user = Accounts.get_user_by_phone(normalized)

        cond do
          # Deactivated employee: don't send the code. We do return the
          # same `account_disabled` 401 we use elsewhere so the client can
          # show "your account was deactivated". Note: this is _slightly_
          # less paranoid than the "always say sent" approach, because it
          # tells an attacker the phone is in our DB. We accept that
          # trade-off — same trade-off `login` makes — because the
          # alternative ("just say sent and never deliver") is worse UX
          # for legitimate ex-employees who'd otherwise wait for a code
          # that never arrives. Added 2026-06-04.
          user && not Accounts.user_active?(user) ->
            conn
            |> put_status(:unauthorized)
            |> json(%{
              error: "account_disabled",
              message:
                "Your account is no longer active. Please contact your admin if this is unexpected."
            })

          true ->
            do_otp_request(conn, normalized, user)
        end
    end
  end

  defp do_otp_request(conn, normalized, user) do
    email = user && user.email
    name = user && user.name

    case OtpStore.request(normalized) do
      {:ok, code} ->
        Logger.info("[OTP] phone=#{normalized} known_user=#{!!user}")

        case deliver_otp(email, normalized, name, code) do
          {:ok, channels} ->
            json(conn, %{sent: true, channels: channels, known_user: !!user})

          {:error, :no_channel} ->
            conn
            |> put_status(:service_unavailable)
            |> json(%{
              error: "no_delivery_channel",
              message: "Couldn't deliver the code (SMS isn't configured). Try again later."
            })

          # Catch-all for upstream SMS-provider failures (Twilio 401,
          # rate limit, network blip, invalid sender, etc.). Previously
          # these crashed with a CaseClauseError → 500 "Internal Server
          # Error" → users blocked from signing in. Now respond with a
          # plain 503 so the client can show a meaningful message.
          {:error, reason} ->
            Logger.error("[OTP] SMS delivery failed: #{inspect(reason)}")

            conn
            |> put_status(:service_unavailable)
            |> json(%{
              error: "sms_delivery_failed",
              message:
                "We couldn't send the code right now. Please try again in a minute or use your email + password."
            })
        end

      {:error, :rate_limited} ->
        conn
        |> put_status(:too_many_requests)
        |> json(%{
          error: "rate_limited",
          message: "Please wait a moment before requesting another code."
        })
    end
  end

  def otp_request(conn, _), do: conn |> put_status(:bad_request) |> json(%{error: "phone required"})

  def otp_verify(conn, %{"phone" => phone, "code" => code} = params)
      when is_binary(phone) and is_binary(code) do
    normalized = normalize_phone(phone)
    name = params["name"] |> to_string() |> String.trim()
    company_name = params["company_name"] |> to_string() |> String.trim()

    existing_user = Accounts.get_user_by_phone(normalized)

    cond do
      existing_user && not Accounts.user_active?(existing_user) ->
        # Defense in depth: even if the otp_request slip-up issued a
        # code, the verify step refuses to mint a token for a
        # deactivated account. Added 2026-06-04.
        conn
        |> put_status(:unauthorized)
        |> json(%{
          error: "account_disabled",
          message:
            "Your account is no longer active. Please contact your admin if this is unexpected."
        })

      existing_user ->
        case OtpStore.verify(normalized, code) do
          {:ok, _} ->
            memberships = Accounts.list_user_memberships(existing_user.id)
            token = Accounts.generate_user_token(existing_user)

            json(conn, %{
              token: token,
              user: render_user(existing_user),
              memberships: Enum.map(memberships, &render_membership/1)
            })

          {:error, reason} ->
            conn |> put_status(:unauthorized) |> json(%{error: to_string(reason)})
        end

      name != "" and company_name != "" ->
        # New user + signup data provided — verify (consume) and create account.
        case OtpStore.verify(normalized, code) do
          {:ok, _} ->
            do_register(
              conn,
              %{"name" => name, "phone" => normalized},
              %{"company_name" => company_name}
            )

          {:error, reason} ->
            conn |> put_status(:unauthorized) |> json(%{error: to_string(reason)})
        end

      true ->
        # New user, no signup data yet — peek (don't consume) so the client
        # can come back with name + company while the OTP is still valid.
        case OtpStore.peek(normalized, code) do
          {:ok, _} ->
            json(conn, %{
              needs_signup: true,
              phone: normalized,
              message: "Phone verified — finish setup by sharing your name and company."
            })

          {:error, reason} ->
            conn |> put_status(:unauthorized) |> json(%{error: to_string(reason)})
        end
    end
  end

  def otp_verify(conn, _) do
    conn |> put_status(:bad_request) |> json(%{error: "phone and code required"})
  end

  defp normalize_phone(phone) do
    phone |> to_string() |> String.replace(~r/[\s\-()]/, "") |> String.trim()
  end

  defp deliver_otp(_email, phone, _name, code) do
    sms_msg =
      "Your Amigo's PayRoll sign-in code is #{code}. " <>
        "It expires in 5 minutes. Do not share it with anyone."

    cond do
      not (is_binary(phone) and phone != "") ->
        {:error, :no_channel}

      not Payroll.SMS.configured?() ->
        {:error, :no_channel}

      true ->
        # OTPs must NEVER route through WhatsApp Sandbox — Twilio's API
        # returns success synchronously (a Message SID), but actual
        # delivery silently fails for any recipient who hasn't sent
        # `join <code>` to the sandbox number first. That broke sign-in
        # for Barjan + most employees after we flipped
        # NOTIFY_PREFERENCE=whatsapp on 2026-05-19 (to enable Divya's
        # WhatsApp daily snapshots).
        #
        # Force SMS for OTP regardless of the global delivery
        # preference. Direct call to the Twilio SMS module bypasses
        # Payroll.SMS.send/2's NOTIFY_PREFERENCE check. Auth-critical
        # messages must not depend on per-user opt-in.
        case Payroll.SMS.Twilio.send(phone, sms_msg) do
          {:ok, _} -> {:ok, ["sms"]}
          {:error, _} = err -> err
        end
    end
  end

  # ----- Registration via phone (OTP-first) -----

  def register_phone_start(conn, params) do
    name = params["name"] |> to_string() |> String.trim()
    phone_raw = params["phone"] |> to_string()
    email = params["email"] |> to_string() |> String.trim() |> String.downcase()
    company_name = params["company_name"] |> to_string() |> String.trim()
    phone = normalize_phone(phone_raw)

    sms_ok? = Payroll.SMS.configured?()

    cond do
      name == "" ->
        bad(conn, %{name: ["is required"]})

      phone == "" ->
        bad(conn, %{phone: ["is required"]})

      company_name == "" ->
        bad(conn, %{company_name: ["is required"]})

      email == "" and not sms_ok? ->
        bad(conn, %{email: ["is required so we can deliver your OTP code (SMS isn't wired yet)"]})

      email != "" and not Regex.match?(~r/^[^\s]+@[^\s]+\.[^\s]+$/, email) ->
        bad(conn, %{email: ["is not valid"]})

      Accounts.get_user_by_phone(phone) ->
        bad(conn, %{phone: ["is already registered"]})

      email != "" and Accounts.get_user_by_email(email) ->
        bad(conn, %{email: ["is already registered"]})

      true ->
        payload = %{
          "kind" => "register",
          "name" => name,
          "phone" => phone,
          "email" => if(email == "", do: nil, else: email),
          "company_name" => company_name
        }

        case OtpStore.request(phone, payload) do
          {:ok, code} ->
            Logger.info("[OTP register] phone=#{phone} email=#{email}")

            case deliver_otp(email, phone, name, code) do
              {:ok, channels} ->
                json(conn, %{sent: true, channels: channels})

              {:error, _} ->
                conn
                |> put_status(:service_unavailable)
                |> json(%{error: "delivery_failed", message: "Couldn't send the code. Try again."})
            end

          {:error, :rate_limited} ->
            conn
            |> put_status(:too_many_requests)
            |> json(%{
              error: "rate_limited",
              message: "Please wait a moment before requesting another code."
            })
        end
    end
  end

  def register_phone_verify(conn, %{"phone" => phone_raw, "code" => code})
      when is_binary(phone_raw) and is_binary(code) do
    phone = normalize_phone(phone_raw)

    case OtpStore.verify(phone, code) do
      {:ok, %{"kind" => "register"} = payload} ->
        do_register(
          conn,
          %{
            "name" => payload["name"],
            "phone" => payload["phone"],
            "email" => payload["email"]
          },
          %{"company_name" => payload["company_name"]}
        )

      {:ok, _other} ->
        conn |> put_status(:unauthorized) |> json(%{error: "wrong_flow"})

      {:error, reason} ->
        conn |> put_status(:unauthorized) |> json(%{error: to_string(reason)})
    end
  end

  def register_phone_verify(conn, _),
    do: bad(conn, %{phone: ["phone and code required"]})

  defp bad(conn, errors) do
    conn |> put_status(:unprocessable_entity) |> json(%{errors: errors})
  end

  # ----- Password reset -----

  def forgot_password(conn, params) do
    # Run the lookup + SMS in a guarded block so any failure (no SMS provider,
    # provider 5xx, unexpected nils) cannot leak a 500 to the user. Security
    # best-practice: never reveal whether an account exists.
    _ =
      try do
        attempt_password_reset(params)
      rescue
        e ->
          Logger.error("[Password reset] exception: #{Exception.message(e)}\n" <>
            Exception.format_stacktrace(__STACKTRACE__))
      catch
        kind, reason ->
          Logger.error("[Password reset] caught: #{inspect({kind, reason})}")
      end

    json(conn, %{
      sent: true,
      message:
        "If an account matches that email or phone, we've sent a password-reset link to the phone on file. It expires in 1 hour."
    })
  end

  defp attempt_password_reset(params) do
    identifier =
      (params["identifier"] || params["email"] || params["phone"] || "")
      |> to_string()
      |> String.trim()

    user =
      cond do
        identifier == "" ->
          nil

        String.contains?(identifier, "@") ->
          Accounts.get_user_by_email(String.downcase(identifier))

        true ->
          lookup_user_by_phone_variants(identifier)
      end

    if user && is_binary(user.phone) and user.phone != "" do
      token = Accounts.generate_password_reset_token(user)
      base_url = "https://#{System.get_env("PHX_HOST", "payroll.amigo.gg")}"
      url = "#{base_url}/reset-password/#{token}"

      Logger.info("[Password reset] user=#{user.id} sms→#{user.phone}")

      body =
        "Reset your Amigo's PayRoll password: #{url} " <>
          "Link expires in 1 hour. If you didn't ask, ignore this."

      try do
        # Same reasoning as deliver_otp/4 — auth-critical messages
        # must bypass WhatsApp Sandbox (silently fails for non-joined
        # recipients). Direct SMS via Twilio.
        Payroll.SMS.Twilio.send(user.phone, body)
      rescue
        e -> Logger.error("[Password reset SMS] failed: #{Exception.message(e)}")
      end
    end

    :ok
  end

  # Look up by phone trying both the raw input and the +91-prefixed variant
  # (common case: user types a 10-digit Indian mobile without country code,
  # but their account is stored with +91).
  defp lookup_user_by_phone_variants(input) do
    clean = input |> String.replace(~r/[\s\-()]/, "") |> String.trim()

    case Accounts.get_user_by_phone(clean) do
      nil ->
        if Regex.match?(~r/^\d{10}$/, clean) do
          Accounts.get_user_by_phone("+91" <> clean)
        else
          nil
        end

      user ->
        user
    end
  end

  def reset_password(conn, %{"token" => token, "password" => password})
      when is_binary(token) and is_binary(password) do
    case Accounts.verify_password_reset_token(token) do
      {:ok, user} ->
        case Accounts.update_password(user, password) do
          {:ok, updated} ->
            session_token = Accounts.generate_user_token(updated)
            json(conn, %{ok: true, token: session_token, user: render_user(updated)})

          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: changeset_errors(cs)})
        end

      {:error, :invalidated} ->
        conn
        |> put_status(:unauthorized)
        |> json(%{error: "invalidated", message: "This link is no longer valid — your password may have been changed already."})

      {:error, _} ->
        conn
        |> put_status(:unauthorized)
        |> json(%{error: "invalid_token", message: "This reset link is invalid or has expired. Request a new one."})
    end
  end

  def reset_password(conn, _),
    do: conn |> put_status(:bad_request) |> json(%{error: "token and password required"})

  def me(%Plug.Conn{assigns: %{current_user: user, scope: scope}} = conn, _params) do
    memberships = Accounts.list_user_memberships(user.id)

    json(conn, %{
      user: render_user(user),
      company: render_company(scope.company),
      role: scope.role,
      memberships: Enum.map(memberships, &render_membership/1)
    })
  end

  @doc """
  PATCH /api/v1/me — update the signed-in user's own profile (name, phone, email).
  Optional `password` field changes the password.
  """
  def update_me(%Plug.Conn{assigns: %{current_user: user}} = conn, params) do
    with {:ok, updated} <- Accounts.update_profile(user, params),
         {:ok, updated} <- maybe_update_password(updated, params) do
      json(conn, %{user: render_user(updated)})
    else
      {:error, cs} ->
        conn |> put_status(:unprocessable_entity) |> json(%{errors: changeset_errors(cs)})
    end
  end

  defp maybe_update_password(user, %{"password" => pw}) when is_binary(pw) and pw != "" do
    Accounts.update_password(user, pw)
  end

  defp maybe_update_password(user, _), do: {:ok, user}

  @max_avatar_bytes 5 * 1024 * 1024
  @uploads_root System.get_env("UPLOADS_ROOT") || "/opt/payroll/uploads"
  @public_path_prefix "/uploads"

  @doc """
  POST /api/v1/me/avatar — multipart upload, field name "avatar".
  Stores the image under /uploads/avatars/<user_id>/<ts>-<rand>.<ext> and
  saves the public path on `users.avatar_path`. Returns the updated user.
  """
  def upload_avatar(%Plug.Conn{assigns: %{current_user: user}} = conn, %{"avatar" => upload}) do
    case save_avatar(upload, user.id) do
      {:ok, public_path} ->
        case Accounts.update_profile(user, %{"avatar_path" => public_path}) do
          {:ok, updated} -> json(conn, %{user: render_user(updated)})
          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: changeset_errors(cs)})
        end

      {:error, msg} ->
        conn |> put_status(:bad_request) |> json(%{error: msg})
    end
  end

  def upload_avatar(conn, _),
    do:
      conn
      |> put_status(:bad_request)
      |> json(%{error: "avatar file (multipart field 'avatar') is required"})

  @doc """
  DELETE /api/v1/me/avatar — revert the user's profile picture to the
  default initials fallback. We only nil-out `avatar_path` on the user
  row; the underlying file is left on disk so an admin can recover it
  later if needed (and to keep this endpoint cheap).
  """
  def delete_avatar(%Plug.Conn{assigns: %{current_user: user}} = conn, _params) do
    case Accounts.update_profile(user, %{"avatar_path" => nil}) do
      {:ok, updated} -> json(conn, %{user: render_user(updated)})

      {:error, cs} ->
        conn |> put_status(:unprocessable_entity) |> json(%{errors: changeset_errors(cs)})
    end
  end

  defp save_avatar(%Plug.Upload{path: tmp_path, content_type: ct}, user_id) do
    cond do
      not String.starts_with?(to_string(ct), "image/") ->
        {:error, "Avatar must be an image."}

      File.stat!(tmp_path).size > @max_avatar_bytes ->
        {:error, "Avatar too large (max 5 MB)."}

      true ->
        ext =
          case ct do
            "image/jpeg" -> "jpg"
            "image/png" -> "png"
            "image/webp" -> "webp"
            "image/gif" -> "gif"
            _ -> "jpg"
          end

        ts = DateTime.utc_now() |> DateTime.to_unix(:millisecond)
        rand = :crypto.strong_rand_bytes(6) |> Base.url_encode64(padding: false)
        rel = "avatars/#{user_id}/#{ts}-#{rand}.#{ext}"
        full = Path.join(@uploads_root, rel)
        File.mkdir_p!(Path.dirname(full))
        File.cp!(tmp_path, full)
        {:ok, "#{@public_path_prefix}/#{rel}"}
    end
  end

  defp save_avatar(_, _), do: {:error, "Avatar file is required."}

  defp render_user(user) do
    %{
      id: user.id,
      email: user.email,
      name: user.name,
      phone: user.phone,
      avatar_url: user.avatar_path,
      # Kiosk-mode users are dedicated devices (e.g. the kitchen
      # entrance phone). On login the web app routes them to the
      # full-screen team-checkin grid instead of /dashboard.
      # See Payroll.Accounts.User schema + migration 20260601200000.
      kiosk_mode: Map.get(user, :kiosk_mode) || false
    }
  end

  defp render_company(nil), do: nil

  defp render_company(c) do
    %{
      id: c.id,
      name: c.name,
      slug: c.slug,
      currency: c.currency,
      country: c.country,
      # ISO weekdays (1=Mon..7=Sun) configured as non-working.
      # Drives the working-days preview on the leave-apply form
      # and the calendar grey-out on the attendance screen.
      weekly_off_days: c.weekly_off_days || [7]
    }
  end

  defp render_membership(m) do
    %{
      role: m.role,
      company: render_company(m.company)
    }
  end

  defp changeset_errors(changeset) do
    Ecto.Changeset.traverse_errors(changeset, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc ->
        String.replace(acc, "%{#{k}}", to_string(v))
      end)
    end)
  end
end
