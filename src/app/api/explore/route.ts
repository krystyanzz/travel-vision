import { respondExplore } from "./handler";
export async function GET(request: Request) { return respondExplore(request); }
