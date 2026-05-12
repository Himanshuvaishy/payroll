defmodule Payroll.Repo.Migrations.InvitationEmailOptional do
  use Ecto.Migration

  def change do
    alter table(:invitations) do
      modify :email, :string, null: true, from: {:string, null: false}
    end
  end
end
