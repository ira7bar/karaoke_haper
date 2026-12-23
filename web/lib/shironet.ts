/** Turn a pasted Shironet song link into a plain one. Returns null if it is not a song page. */
export function canonicalShironetUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  const performer = url.searchParams.get("prfid") ?? "";
  const work = url.searchParams.get("wrkid") ?? "";
  if (url.hostname !== "shironet.mako.co.il" || !/^\d+$/.test(performer) || !/^\d+$/.test(work)) return null;
  return `https://shironet.mako.co.il/artist?type=lyrics&lang=1&prfid=${performer}&wrkid=${work}`;
}
