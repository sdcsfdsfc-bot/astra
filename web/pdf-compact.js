export async function compactPdf(file) {
  if (file.size > 32_000_000) throw new Error('32MB보다 큰 PDF는 먼저 압축하거나 여러 파일로 나눠 주세요.');
  const worker = new Worker('/pdf-upload-worker.js', {type: 'module'});
  try {
    const original = await file.arrayBuffer();
    const bytes = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('PDF 압축 시간이 길어졌어요. 파일을 나눠 다시 시도해 주세요.')), 60_000);
      worker.onmessage = event => {
        clearTimeout(timeout);
        resolve(event.data);
      };
      worker.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('이 PDF를 브라우저에서 압축할 수 없어요.'));
      };
      worker.postMessage(original, [original]);
    });
    if (!bytes?.length || bytes.length > 8_000_000) throw new Error('압축 후에도 8MB를 넘거나 읽을 수 없는 PDF예요. 파일을 나눠 올려 주세요.');
    return new File([bytes], file.name, {type: 'application/pdf', lastModified: file.lastModified});
  } finally {
    worker.terminate();
  }
}
