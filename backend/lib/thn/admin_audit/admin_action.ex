defmodule Thn.AdminAudit.AdminAction do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Accounts.User

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_admin_actions" do
    field :action, :string
    field :target_type, :string
    field :target_id, :string
    field :before, :map
    field :after, :map
    field :reason, :string
    field :occurred_at, :utc_datetime
    belongs_to :admin_user, User
    belongs_to :impersonating_user, User
  end

  def changeset(action, attrs) do
    action
    |> cast(attrs, [
      :admin_user_id, :impersonating_user_id, :action, :target_type, :target_id,
      :before, :after, :reason, :occurred_at
    ])
    |> validate_required([:admin_user_id, :action, :target_type])
  end
end
