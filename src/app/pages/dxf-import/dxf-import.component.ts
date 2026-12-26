import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { CadApiService } from '../../core/api/cad-api.service';
import { DxfImportResult } from '../../core/models';

@Component({
  selector: 'app-dxf-import',
  imports: [FormsModule, RouterModule],
  templateUrl: './dxf-import.component.html',
  styleUrl: './dxf-import.component.css',
})
export class DxfImportComponent {
  private readonly cadApi = inject(CadApiService);

  readonly selectedFile = signal<File | null>(null);
  readonly uploading = signal(false);
  readonly dragOver = signal(false);
  readonly invertY = signal(false);
  readonly applyUnitConversion = signal(false);
  readonly coordOrder = signal('XYZ');
  readonly result = signal<DxfImportResult | null>(null);
  readonly error = signal<string | null>(null);

  // ---------- Drag & drop ----------

  onDragOver(e: DragEvent): void {
    e.preventDefault();
    this.dragOver.set(true);
  }

  onDragLeave(): void {
    this.dragOver.set(false);
  }

  onDrop(e: DragEvent): void {
    e.preventDefault();
    this.dragOver.set(false);
    const file = e.dataTransfer?.files?.[0] ?? null;
    this.setFile(file);
  }

  // ---------- File input ----------

  onFileSelected(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    this.setFile(file);
  }

  // ---------- Логика ----------

  private setFile(file: File | null): void {
    this.error.set(null);
    this.result.set(null);

    if (!file) {
      this.selectedFile.set(null);
      return;
    }

    if (!file.name.toLowerCase().endsWith('.dxf')) {
      this.error.set('Ожидается файл с расширением .dxf');
      this.selectedFile.set(null);
      return;
    }

    this.selectedFile.set(file);
  }

  async upload(): Promise<void> {
    const file = this.selectedFile();
    if (!file || this.uploading()) return;

    this.uploading.set(true);
    this.error.set(null);
    this.result.set(null);

    try {
      const res = await this.cadApi.importDxf(
        file,
        this.invertY(),
        this.applyUnitConversion(),
        this.coordOrder(),
      );
      this.result.set(res);
      this.selectedFile.set(null);
    } catch (err: unknown) {
      this.error.set(this.errMessage(err));
    } finally {
      this.uploading.set(false);
    }
  }

  clear(): void {
    this.selectedFile.set(null);
    this.result.set(null);
    this.error.set(null);
  }

  formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  }

  private errMessage(err: unknown): string {
    const anyErr = err as {
      error?: { message?: string; title?: string };
      message?: string;
    };
    return anyErr?.error?.message ?? anyErr?.error?.title ?? anyErr?.message ?? 'Ошибка импорта';
  }
}
