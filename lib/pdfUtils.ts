import { PDFDocument } from 'pdf-lib';

export interface PageRange {
    start: number;
    end: number;
}

export async function mergePDFs(files: File[]): Promise<Uint8Array> {
    const mergedPdf = await PDFDocument.create();

    for (const file of files) {
        const arrayBuffer = await file.arrayBuffer();
        const pdf = await PDFDocument.load(arrayBuffer);
        const copiedPages = await mergedPdf.copyPages(pdf, pdf.getPageIndices());
        copiedPages.forEach((page) => mergedPdf.addPage(page));
    }

    return mergedPdf.save();
}

export async function splitPDF(
    file: File,
    ranges: PageRange[]
): Promise<{ bytes: Uint8Array; label: string }[]> {
    const arrayBuffer = await file.arrayBuffer();
    const srcPdf = await PDFDocument.load(arrayBuffer);
    const results: { bytes: Uint8Array; label: string }[] = [];

    for (const range of ranges) {
        const newPdf = await PDFDocument.create();
        const startIdx = range.start - 1;
        const endIdx = Math.min(range.end - 1, srcPdf.getPageCount() - 1);
        const indices = [];
        for (let i = startIdx; i <= endIdx; i++) {
            indices.push(i);
        }
        const copiedPages = await newPdf.copyPages(srcPdf, indices);
        copiedPages.forEach((page) => newPdf.addPage(page));
        const bytes = await newPdf.save();
        results.push({
            bytes,
            label: `pages_${range.start}-${range.end}.pdf`,
        });
    }

    return results;
}

export async function removePagesFromPDF(
    file: File,
    pageIndicesToRemove: number[]
): Promise<Uint8Array> {
    const arrayBuffer = await file.arrayBuffer();
    const srcPdf = await PDFDocument.load(arrayBuffer);
    const totalPages = srcPdf.getPageCount();
    const removeSet = new Set(pageIndicesToRemove);

    const newPdf = await PDFDocument.create();
    const keepIndices = [];
    for (let i = 0; i < totalPages; i++) {
        if (!removeSet.has(i)) {
            keepIndices.push(i);
        }
    }

    if (keepIndices.length === 0) {
        throw new Error('Cannot remove all pages');
    }

    const copiedPages = await newPdf.copyPages(srcPdf, keepIndices);
    copiedPages.forEach((page) => newPdf.addPage(page));
    return newPdf.save();
}

export function downloadBlob(data: Uint8Array, filename: string) {
    const blob = new Blob([new Uint8Array(data)], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = /\.pdf$/i.test(filename) ? filename : `${filename}.pdf`;
    document.body.appendChild(link);
    try {
        link.click();
    } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
}

export function formatFileSize(bytes: number): string {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}
