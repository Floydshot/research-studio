const { createWorker, OEM, PSM } = require('tesseract.js');

async function recognize(paths) {
  const languagePath = process.env.TREEHOUSE_TESSDATA;
  const worker = await createWorker('eng', OEM.LSTM_ONLY, languagePath ? {
    langPath: languagePath, gzip: false, cacheMethod: 'none'
  } : {});
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
    const pages = [];
    for (const path of paths) {
      const { data } = await worker.recognize(path);
      pages.push(data.text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
    }
    process.stdout.write(JSON.stringify(pages));
  } finally {
    await worker.terminate();
  }
}

recognize(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
