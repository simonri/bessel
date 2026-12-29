/** Saves a file fetched with the user's token, which a plain link can't send. */
export function saveFile(data: Blob, name: string): void {
  const url = URL.createObjectURL(data);
  Object.assign(document.createElement("a"), {
    href: url,
    download: name,
  }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
