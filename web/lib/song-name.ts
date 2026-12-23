/** Turn an audio file's name into a song name: "Artist - Song (320k) (1).mp3" -> "Artist - Song". */
export function songNameFromFile(filename: string): string {
  return filename
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/_/g, " ")
    // What converters and browsers add: bit rates, their own address, copy numbers.
    .replace(/[([]?\b\d{2,3}\s?k(bps)?\b[)\]]?/gi, " ")
    .replace(/[([]?\b(www\.)?[a-z0-9-]+\.(com|net|org|lt|cc|io|is|to|nu|app|mobi)\b[)\]]?/gi, " ")
    .replace(/\(\d{1,2}\)\s*$/, " ")
    // A track number: "03. Song" or "03 - Song".
    .replace(/^\s*\d{1,2}(\.|\s+-)\s+/, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–]+|[\s\-–]+$/g, "")
    .slice(0, 200);
}
