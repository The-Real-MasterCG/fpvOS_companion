// Text saved as a file on this computer: the log, a recording's gyro or
// readings.
//
// A browser downloads it and shows that itself. The desktop app's window does
// not: with no download handler of the app's, its webview writes a download
// into the Downloads folder with no dialog and no sign of it (wry's default
// handler allows every download, and on Windows marks it handled, which hides
// WebView2's own download dialog). Save looked like it did nothing. So the
// app's `file` module (file 1) asks where with the system's Save dialog and
// writes the file; an app without it still gets the download, and is told
// where that went.
//
// Resolves what there is to tell: where the file is; '' in a browser, which
// shows the download itself; null when the Save dialog was cancelled. Rejects
// when the app could not write the file.
export const DOWNLOADS = 'your Downloads folder';

export async function saveText(text, name, type = 'text/plain', { app = globalThis.fpvosDesktop, doc = globalThis.document } = {}) {
  if (app?.modules?.file >= 1) {
    const path = await app.file.saveText(name, text);
    return path ? `Saved ${path}` : null;
  }
  const a = doc.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  // in the page while clicked, and the URL kept a minute: a download may read
  // it after click() returns
  doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return app ? `Saved ${name} in ${DOWNLOADS}` : '';
}
