
import { expect, it, vi } from "vitest";
import { TelegramApiError, TelegramClient } from "./client";
import { runPolling } from "./polling";

it.each([400, 429])("advances the offset after a handler error %s", async status => {
  const controller = new AbortController();
  const client = new TelegramClient("test");
  const updates = vi.spyOn(client, "getUpdates").mockResolvedValueOnce([{ update_id: 5 }, { update_id: 6 }])
    .mockImplementationOnce(async () => { controller.abort(); return []; });
  const handle = vi.fn().mockRejectedValueOnce(new TelegramApiError(status)).mockResolvedValue(undefined);
  await runPolling(client, handle, controller.signal);
  expect(handle).toHaveBeenCalledTimes(2);
  expect(updates).toHaveBeenLastCalledWith(7, controller.signal);
});
