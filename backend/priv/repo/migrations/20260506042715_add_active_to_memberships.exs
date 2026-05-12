defmodule Payroll.Repo.Migrations.AddActiveToMemberships do
  use Ecto.Migration

  def change do
    alter table(:memberships) do
      add :active, :boolean, default: true, null: false
      add :revoked_at, :utc_datetime
    end

    create index(:memberships, [:user_id, :active])
  end
end
