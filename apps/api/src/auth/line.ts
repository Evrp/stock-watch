import {
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { z } from "zod";
import { readEnv } from "../env";

const verifiedClaims = z.object({
  iss: z.literal("https://access.line.me"),
  sub: z.string().regex(/^U[\da-f]{32}$/i),
  aud: z.string(),
  exp: z.number().int(),
  name: z.string().min(1).max(200).optional(),
});

export async function verifyLineIdToken(idToken: string) {
  const channelId = readEnv().LINE_LOGIN_CHANNEL_ID;
  const response = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    body: new URLSearchParams({ id_token: idToken, client_id: channelId }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {
    throw new ServiceUnavailableException("LINE Login unavailable");
  });

  if (response.status >= 500 || response.status === 429)
    throw new ServiceUnavailableException("LINE Login unavailable");
  if (!response.ok)
    throw new UnauthorizedException("LINE token verification failed");

  const claims = verifiedClaims.safeParse(
    await response.json().catch(() => null),
  );
  if (
    !claims.success ||
    claims.data.aud !== channelId ||
    claims.data.exp <= Date.now() / 1000
  ) {
    throw new UnauthorizedException("LINE token verification failed");
  }
  return { id: claims.data.sub, name: claims.data.name ?? "LINE" };
}
