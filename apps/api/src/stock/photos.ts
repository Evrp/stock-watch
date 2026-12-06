import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { photoSizeLimit, photoTypeSchema } from "@stockwatch/shared";
import { newId } from "../data";
import { readEnv } from "../env";

let client: S3Client | undefined;

function storage() {
  const env = readEnv();
  if (!env.S3_BUCKET || !env.AWS_REGION)
    throw new ServiceUnavailableException("Photo storage unavailable");
  client ??= new S3Client({
    region: env.AWS_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: Boolean(env.S3_ENDPOINT),
    maxAttempts: 2,
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
  return { client, bucket: env.S3_BUCKET };
}

function objectKey(shopId: string, userId: string, fileId: string) {
  return `stockwatch/${shopId}/${userId}/${fileId}`;
}

export async function signPhotoUpload(
  shopId: string,
  userId: string,
  contentType: string,
  size: number,
) {
  const { client, bucket } = storage();
  const fileId = newId();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: objectKey(shopId, userId, fileId),
    ContentType: contentType,
    ContentLength: size,
    IfNoneMatch: "*",
  });
  const upload_url = await getSignedUrl(client, command, {
    expiresIn: 300,
    signableHeaders: new Set([
      "content-type",
      "content-length",
      "if-none-match",
    ]),
  }).catch(() => {
    throw new ServiceUnavailableException("Photo storage unavailable");
  });
  return {
    upload_url,
    photo_url: `/api/shops/${shopId}/photos/${userId}/${fileId}`,
    headers: { "Content-Type": contentType, "If-None-Match": "*" },
  };
}

export async function verifyPhoto(url: string, shopId: string, userId: string) {
  const prefix = `/api/shops/${shopId}/photos/${userId}/`;
  if (!url.startsWith(prefix))
    throw new BadRequestException("Photo belongs to another account or shop");
  const key = objectKey(shopId, userId, url.slice(prefix.length));
  const { client, bucket } = storage();
  const head = await client
    .send(new HeadObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(5000),
    })
    .catch((error: unknown) => {
      if (
        error instanceof Error &&
        ["NotFound", "NoSuchKey", "Forbidden"].includes(error.name)
      ) {
        throw new BadRequestException(
          "Photo could not be verified. Upload it again.",
        );
      }
      throw new ServiceUnavailableException("Photo storage unavailable");
    });
  if (
    !photoTypeSchema.safeParse(head.ContentType).success ||
    !head.ContentLength ||
    head.ContentLength > photoSizeLimit
  )
    throw new BadRequestException("Invalid photo");
}

export async function signPhotoRead(
  shopId: string,
  userId: string,
  fileId: string,
) {
  const { client, bucket } = storage();
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: bucket,
      Key: objectKey(shopId, userId, fileId),
      ResponseContentDisposition: "attachment",
      ResponseCacheControl: "private, no-store",
    }),
    { expiresIn: 60 },
  ).catch(() => {
    throw new ServiceUnavailableException("Photo storage unavailable");
  });
}
