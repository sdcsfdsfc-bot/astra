import {PDFDocument} from 'pdf-lib';

self.onmessage = async ({data}) => {
  try {
    const pdf = await PDFDocument.load(data, {updateMetadata: false});
    const bytes = await pdf.save({useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false});
    self.postMessage(bytes, [bytes.buffer]);
  } catch {
    self.postMessage(null);
  }
};
