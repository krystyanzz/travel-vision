import { alertListQuerySchema, createAlertSchema } from "../../../core/contracts";
import { alertError, alertJson, forOwner, requestBody } from "./handler";

export async function GET(request: Request) {
  return forOwner(request, async (repo, ownerId) => {
    const query = alertListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!query.success) return alertError("VALIDATION_ERROR", "Confira os parâmetros da listagem.", 400);
    const { limit, cursor } = query.data;
    const { items, nextCursor } = await repo.listAlerts(ownerId, limit, cursor);
    return alertJson({ items, pagination: { limit, nextCursor, hasMore: nextCursor !== null } });
  });
}

export async function POST(request: Request) {
  return forOwner(request, async (repo, ownerId, wake) => {
    const payload = await requestBody(request);
    const draft = createAlertSchema.safeParse(payload && typeof payload === "object" && "draft" in payload ? payload.draft : payload);
    if (!draft.success) return alertError("VALIDATION_ERROR", "Confira a rota, as datas e os limites do alerta.", 400);
    const rule = await repo.createAlert(ownerId, draft.data, new Date());
    wake();
    return alertJson(rule, 201);
  });
}
