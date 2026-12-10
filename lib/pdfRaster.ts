import type { PDFPageProxy } from 'pdfjs-dist';

export async function loadPdf(data: ArrayBuffer) {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
    return pdfjs.getDocument({ data }).promise;
}

export async function renderPdfPage(page: PDFPageProxy) {
    const { width, height } = page.getViewport({ scale: 1 });
    const scale = Math.min(3, 4096 / Math.max(width, height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return { canvas, width, height };
}
