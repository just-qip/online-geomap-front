import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { PointApiService } from '../../core/api/point-api.service';
import { PointRequest } from '../../core/models';

/** Одна распарсенная точка до отправки на сервер. */
interface ParsedPoint {
  number: string;
  z: number;
  x: number;
  y: number;
}

@Component({
  selector: 'app-point-import',
  imports: [FormsModule, RouterModule],
  templateUrl: './point-import.component.html',
  styleUrl: './point-import.component.css',
})
export class PointImportComponent {
  private readonly api = inject(PointApiService);

  readonly text = signal('');
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly summary = signal<{ created: number; failed: number } | null>(null);

  /** Разбирает текст вида «номер Z X Y» (разделители — пробел или таб). */
  private parse(text: string): { points: ParsedPoint[]; errors: string[] } {
    const points: ParsedPoint[] = [];
    const errors: string[] = [];

    text.split(/\r?\n/).forEach((raw, i) => {
      const line = raw.trim();
      if (!line) return;

      const tokens = line.split(/\s+/);
      if (tokens.length < 4) {
        errors.push(`Строка ${i + 1}: ожидается «номер Z X Y», получено ${tokens.length} столбцов`);
        return;
      }

      const number = tokens[0];
      const z = Number(tokens[1]);
      const x = Number(tokens[2]);
      const y = Number(tokens[3]);

      if (!Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) {
        errors.push(`Строка ${i + 1}: нечисловые координаты`);
        return;
      }

      points.push({ number, z, x, y });
    });

    return { points, errors };
  }

  async import(): Promise<void> {
    if (this.loading()) return;

    const { points, errors } = this.parse(this.text());
    if (points.length === 0) {
      this.error.set(errors.length ? errors.join('\n') : 'Нет данных для импорта');
      return;
    }

    this.loading.set(true);
    this.error.set(null);
    this.summary.set(null);

    let created = 0;
    const failures: string[] = [];

    for (const p of points) {
      try {
        const req: PointRequest = {
          number: p.number,
          name: '',
          description: '',
          x: p.x,
          y: p.y,
          z: p.z,
        };
        await this.api.create(req);
        created++;
      } catch (err: unknown) {
        failures.push(`№${p.number}: ${this.errMessage(err)}`);
      }
    }

    this.loading.set(false);
    this.summary.set({ created, failed: failures.length });

    const all = [...errors, ...failures];
    if (all.length) this.error.set(all.join('\n'));
  }

  clear(): void {
    this.text.set('');
    this.error.set(null);
    this.summary.set(null);
  }

  private errMessage(err: unknown): string {
    const e = err as { error?: { title?: string; message?: string }; message?: string };
    return e?.error?.title ?? e?.error?.message ?? e?.message ?? 'ошибка';
  }
}
