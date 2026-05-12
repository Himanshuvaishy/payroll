defmodule Payroll.Repo.Migrations.AddAvatarToUsers do
  use Ecto.Migration

  def change do
    alter table(:users) do
      # Stored as a public path like "/uploads/avatars/123/abc.jpg" so the
      # frontend can render it directly without an extra round trip.
      add :avatar_path, :string
    end
  end
end
