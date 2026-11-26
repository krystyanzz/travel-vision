import { patchAlertSchema } from "../../../../core/contracts";
import { alertError, alertJson, forOwner, ownerIdSchema, requestBody } from "../handler";

interface Context { params: Promise<{ id: string }> }

export async function PATCH(request: Request, context: Context) {
  return forOwner(request, async (repo, ownerId, wake) => {
    const { id } = await context.params;
    const publicId = ownerIdSchema.safeParse(id);
    const patch = patchAlertSchema.safeParse(await requestBody(request));
    if (!publicId.success || !patch.success) return alertError("VALIDATION_ERROR", "Confira a identificação e os campos do alerta.", 400);
    const rule = await repo.patchAlert(ownerId, publicId.data, patch.data, new Date());
    if (!rule) return alertError("NOT_FOUND", "Alerta não encontrado.", 404);
    wake();
    return alertJson(rule);
  });
}

export async function DELETE(request: Request, context: Context) {
  return forOwner(request, async (repo, ownerId) => {
    const publicId = ownerIdSchema.safeParse((await context.params).id);
    if (!publicId.success) return alertError("VALIDATION_ERROR", "Identificação do alerta inválida.", 400);
    if (!await repo.deleteAlert(ownerId, publicId.data)) return alertError("NOT_FOUND", "Alerta não encontrado.", 404);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  });
}
