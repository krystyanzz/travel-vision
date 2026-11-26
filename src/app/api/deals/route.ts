import { respondExplore } from "../explore/handler";
export async function GET(request: Request) { return respondExplore(request, 70); }
