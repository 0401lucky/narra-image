import { storageAdminResponse } from "@/lib/storage/image-management";
import { getImgBedSettings, runImgBedAction, saveImgBedSettings } from "@/lib/storage/imgbed-config";

export const dynamic = "force-dynamic";

async function body(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new SyntaxError();
  }
  return request.json();
}

export async function GET(request: Request) {
  return storageAdminResponse("owner", () => getImgBedSettings(new URL(request.url).searchParams.get("page")));
}

export async function PUT(request: Request) {
  return storageAdminResponse("owner", async () => saveImgBedSettings(await body(request)));
}

export async function POST(request: Request) {
  return storageAdminResponse("owner", async () => runImgBedAction(await body(request)));
}
