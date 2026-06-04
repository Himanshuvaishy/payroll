defmodule Payroll.Repo.Migrations.AddAttachmentToHrTemplates do
  use Ecto.Migration

  @moduledoc """
  Optional file attachment per HR template — typically a PDF (job
  brief, offer letter sample, etc.) that the admin uploads once and
  can download whenever they send the template out. For now we
  support a single attachment per template; we can split into a
  separate `template_attachments` table later if multi-file becomes a
  real ask.

  Stored on local disk under
    /opt/payroll/uploads/template-attachments/<template_id>/<ts>-<rand>.<ext>
  and served by Plug.Static at /uploads/...

  Added 2026-06-04 per Himanshu's request on
  /admin/templates/12 — body says "Please find the job details
  attached", so admins need a place to actually attach the PDF.
  """

  def change do
    alter table(:hr_templates) do
      add :attachment_path, :string
      add :attachment_filename, :string
      add :attachment_mime, :string
      add :attachment_size_bytes, :integer
    end
  end
end
