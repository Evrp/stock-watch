import { BadRequestException } from "@nestjs/common";
import type { z } from "zod";

export function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new BadRequestException({
      message: "Invalid request",
      fields: result.error.issues.map((issue) => issue.path.join(".")),
    });
  }
  return result.data;
}
