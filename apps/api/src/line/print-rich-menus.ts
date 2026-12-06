import { z } from "zod";
import { richMenu } from "./rich-menu";

const liffUrl = z
  .string()
  .regex(/^https:\/\/liff\.line\.me\/[a-zA-Z0-9-]+\/?$/)
  .safeParse(process.env.LINE_LIFF_URL);
const role = z.enum(["employee", "shop_admin"]).safeParse(process.argv[2]);

if (!liffUrl.success || !role.success) {
  console.error("Set LINE_LIFF_URL and pass employee or shop_admin.");
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(richMenu(role.data, liffUrl.data), null, 2));
}
