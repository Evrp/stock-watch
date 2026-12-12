import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { photoSizeLimit, photoTypeSchema } from "@stockwatch/shared";
import { newId } from "../data";
import { readEnv } from "../env";

const firebaseAppName = "stockwatch-storage";

function storageBucket() {
  const env = readEnv();
  if (!env.FIREBASE_STORAGE_BUCKET)
    throw new ServiceUnavailableException("Photo storage unavailable");
  let app = getApps().find((entry) => entry.name === firebaseAppName);
  if (!app) {
    try {
      const credential = env.FIREBASE_SERVICE_ACCOUNT
        ? cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT))
        : env.FIREBASE_SERVICE_ACCOUNT_FILE
          ? cert(env.FIREBASE_SERVICE_ACCOUNT_FILE)
          : undefined;
      if (!credential && !env.FIREBASE_STORAGE_EMULATOR_HOST)
        throw new Error("Firebase credentials are missing");
      app = initializeApp(
        {
          ...(credential ? { credential } : {}),
          storageBucket: env.FIREBASE_STORAGE_BUCKET,
        },
        firebaseAppName,
      );
    } catch {
      throw new ServiceUnavailableException("Photo storage unavailable");
    }
  }
  return getStorage(app).bucket(env.FIREBASE_STORAGE_BUCKET);
}

function objectKey(shopId: string, userId: string, fileId: string) {
  return `stockwatch/${shopId}/${userId}/${fileId}`;
}

export function photoUploadTarget(
  shopId: string,
  userId: string,
  fileId: string,
  uploadToken: string,
  contentType: string,
) {
  return {
    upload_url: `/api/shops/${shopId}/photos/upload/${userId}/${fileId}`,
    photo_url: `/api/shops/${shopId}/photos/${userId}/${fileId}`,
    headers: {
      "Content-Type": contentType,
      "X-Photo-Upload-Token": uploadToken,
    },
  };
}

export async function storePhoto(
  shopId: string,
  userId: string,
  fileId: string,
  contentType: string,
  content: Buffer,
) {
  try {
    await storageBucket()
      .file(objectKey(shopId, userId, fileId))
      .save(content, {
        resumable: false,
        metadata: { contentType },
        preconditionOpts: { ifGenerationMatch: 0 },
      });
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? Number(error.code)
        : undefined;
    if (code === 412)
      throw new ConflictException("Photo upload token already used");
    throw new ServiceUnavailableException("Photo storage unavailable");
  }
}

export async function verifyPhoto(url: string, shopId: string, userId: string) {
  const prefix = `/api/shops/${shopId}/photos/${userId}/`;
  if (!url.startsWith(prefix))
    throw new BadRequestException("Photo belongs to another account or shop");
  const key = objectKey(shopId, userId, url.slice(prefix.length));
  const bucket = storageBucket();
  const [metadata] = await bucket
    .file(key)
    .getMetadata()
    .catch((error: unknown) => {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;
      if (
        code === 403 ||
        code === 404 ||
        (error instanceof Error &&
          ["NotFound", "NoSuchKey"].includes(error.name))
      ) {
        throw new BadRequestException(
          "Photo could not be verified. Upload it again.",
        );
      }
      throw new ServiceUnavailableException("Photo storage unavailable");
    });
  if (
    !photoTypeSchema.safeParse(metadata.contentType).success ||
    !metadata.size ||
    Number(metadata.size) > photoSizeLimit
  )
    throw new BadRequestException("Invalid photo");
}

export async function readPhoto(
  shopId: string,
  userId: string,
  fileId: string,
) {
  const file = storageBucket().file(objectKey(shopId, userId, fileId));
  try {
    const [metadata] = await file.getMetadata();
    const contentType = metadata.contentType ?? "";
    const size = Number(metadata.size);
    if (
      !photoTypeSchema.safeParse(contentType).success ||
      !size ||
      size > photoSizeLimit
    )
      throw new BadRequestException("Invalid photo");
    const [content] = await file.download();
    return { content, contentType };
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? Number(error.code)
        : undefined;
    if (code === 404) throw new NotFoundException();
    throw new ServiceUnavailableException("Photo storage unavailable");
  }
}
