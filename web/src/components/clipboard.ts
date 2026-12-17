export async function copyMarkdown(markdown: string): Promise<boolean> {
  let copied = false;
  try {
    await navigator.clipboard.writeText(markdown);
    copied = true;
  } catch {
    const text = document.createElement('textarea');
    text.value = markdown;
    text.className = 'copy-temp';
    document.body.append(text);
    try {
      text.select();
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    } finally {
      text.remove();
    }
  }
  return copied;
}
