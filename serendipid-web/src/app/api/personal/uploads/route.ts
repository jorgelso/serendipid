import { NextRequest, NextResponse } from "next/server";
import { sendStyleUploads } from "@/lib/personal";
import { errorResponse } from "@/lib/routeError";

/** Pictures of clothes the owner likes or owns. Forwarded as they are; the
 * backend checks that each really is a picture and gives it a name of its own. */
export async function POST(request: NextRequest) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid upload." }, { status: 400 });
  }
  const files = form.getAll("files").filter((entry): entry is File => entry instanceof File && entry.size > 0);
  if (files.length === 0) return NextResponse.json({ error: "No picture was sent." }, { status: 400 });

  const out = new FormData();
  for (const file of files) out.append("files", file, file.name);
  for (const field of ["kind", "note", "source"]) {
    const value = form.get(field);
    if (typeof value === "string") out.append(field, value);
  }
  try {
    return NextResponse.json({ results: await sendStyleUploads(out) });
  } catch (err) {
    return errorResponse(err);
  }
}
