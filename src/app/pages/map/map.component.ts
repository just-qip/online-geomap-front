import {
  Component,
  inject,
  signal,
  computed,
  effect,
  HostListener,
  ViewChild,
  ElementRef,
  DestroyRef,
  afterNextRender,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { httpResource } from '@angular/common/http';
import { PointApiService } from '../../core/api/point-api.service';
import { Point, PointRequest, BboxQuery } from '../../core/models';

type Mode = 'view' | 'create' | 'edit';

@Component({
  selector: 'app-map',
  imports: [FormsModule, DecimalPipe],
  templateUrl: './map.component.html',
  styleUrl: './map.component.css',
})
export class MapComponent {
  private readonly api = inject(PointApiService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('svg', { static: true }) svgRef!: ElementRef<SVGSVGElement>;
  @ViewChild('mapContainer', { static: true }) mapContainerRef!: ElementRef<HTMLDivElement>;

  // ---------- Размеры viewBox (в CSS-пикселях, 1 единица = 1 px) ----------
  readonly viewBoxW = signal(800);
  readonly viewBoxH = signal(600);

  // ---------- Состояние карты ----------
  readonly centerX = signal(350);
  readonly centerY = signal(300);
  readonly zoom = signal(1);

  // ---------- Состояние UI ----------
  readonly mode = signal<Mode>('view');
  readonly selectedId = signal<number | null>(null);
  readonly form = signal<PointRequest>(this.emptyForm());
  readonly saving = signal(false);
  readonly actionError = signal<string | null>(null);

  // ---------- Bbox + debounce ----------
  readonly currentBbox = computed<BboxQuery>(() => {
    const cx = this.centerX();
    const cy = this.centerY();
    const z = this.zoom();
    const halfW = this.viewBoxW() / 2 / z;
    const halfH = this.viewBoxH() / 2 / z;
    return {
      minX: cx - halfW,
      maxX: cx + halfW,
      minY: cy - halfH,
      maxY: cy + halfH,
      limit: 5000,
    };
  });

  private readonly debouncedBbox = signal<BboxQuery>(this.currentBbox());

  private readonly pointsResource = httpResource<Point[]>(
    () => this.api.bboxUrl(this.debouncedBbox()),
    { defaultValue: [] },
  );

  readonly points = computed(() => this.pointsResource.value() ?? []);
  readonly loading = computed(() => this.pointsResource.isLoading());
  readonly error = computed(() => this.actionError() ?? this.resourceError());

  readonly selectedPoint = computed<Point | null>(() => {
    const id = this.selectedId();
    return id === null ? null : (this.points().find((p) => p.id === id) ?? null);
  });

  // ---------- Адаптивная сетка ----------
  /** Шаг сетки в мировых координатах, подобранный под текущий zoom. */
  private readonly gridStep = computed<number>(() => {
    const targetPx = 100; // желаемое расстояние в пикселях
    const rawWorld = targetPx / this.zoom(); // сколько это в мировых единицах
    const steps = [1, 5, 10, 50, 100, 500, 1000, 5000, 10000, 50000];
    for (const s of steps) if (s >= rawWorld) return s;
    return steps[steps.length - 1];
  });

  readonly gridX = computed(() => {
    const b = this.debouncedBbox();
    const step = this.gridStep();
    const start = Math.floor(b.minX / step) * step;
    const end = Math.ceil(b.maxX / step) * step;
    const arr: number[] = [];
    for (let x = start; x <= end; x += step) arr.push(x);
    return arr;
  });

  readonly gridY = computed(() => {
    const b = this.debouncedBbox();
    const step = this.gridStep();
    const start = Math.floor(b.minY / step) * step;
    const end = Math.ceil(b.maxY / step) * step;
    const arr: number[] = [];
    for (let y = start; y <= end; y += step) arr.push(y);
    return arr;
  });

  readonly visibleBboxLabel = computed(() => {
    const b = this.debouncedBbox();
    return `X [${b.minX.toFixed(0)}..${b.maxX.toFixed(0)}] · Y [${b.minY.toFixed(0)}..${b.maxY.toFixed(0)}]`;
  });

  // pan/drag
  private dragging = false;
  private wasDrag = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragStartCenterX = 0;
  private dragStartCenterY = 0;
  private readonly dragThreshold = 3;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Debounce для bbox
    effect(() => {
      const b = this.currentBbox();
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => this.debouncedBbox.set(b), 200);
    });

    // Наблюдаем за размером контейнера — синхронизируем viewBox с пикселями
    afterNextRender(() => {
      const el = this.mapContainerRef.nativeElement;
      const ro = new ResizeObserver((entries) => {
        const r = entries[0].contentRect;
        this.viewBoxW.set(Math.max(1, Math.round(r.width)));
        this.viewBoxH.set(Math.max(1, Math.round(r.height)));
      });
      ro.observe(el);
      this.destroyRef.onDestroy(() => ro.disconnect());
    });
  }

  // ---------- Преобразования координат ----------

  geodeticToScreenX(gx: number): number {
    return (gx - this.centerX()) * this.zoom() + this.viewBoxW() / 2;
  }

  geodeticToScreenY(gy: number): number {
    // Y-ось перевёрнута: геодезическая растёт вверх, экранная — вниз
    return this.viewBoxH() / 2 - (gy - this.centerY()) * this.zoom();
  }

  screenToGeodeticX(sx: number): number {
    return (sx - this.viewBoxW() / 2) / this.zoom() + this.centerX();
  }

  screenToGeodeticY(sy: number): number {
    return (this.viewBoxH() / 2 - sy) / this.zoom() + this.centerY();
  }

  // ---------- Zoom ----------

  onWheel(e: WheelEvent): void {
    e.preventDefault();
    const svgPt = this.eventToViewBox(e);
    if (!svgPt) return;

    const gxBefore = this.screenToGeodeticX(svgPt.x);
    const gyBefore = this.screenToGeodeticY(svgPt.y);

    const newZoom = Math.max(0.05, Math.min(50, this.zoom() * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    this.zoom.set(newZoom);

    // Держим курсор на той же мировой точке
    this.centerX.set(gxBefore - (svgPt.x - this.viewBoxW() / 2) / newZoom);
    this.centerY.set(gyBefore + (svgPt.y - this.viewBoxH() / 2) / newZoom);
  }

  zoomIn(): void {
    this.zoom.update((z) => Math.min(50, z * 1.5));
  }

  zoomOut(): void {
    this.zoom.update((z) => Math.max(0.05, z / 1.5));
  }

  resetZoom(): void {
    this.zoom.set(1);
    this.centerX.set(350);
    this.centerY.set(300);
  }

  // ---------- Pan ----------

  onMouseDown(e: MouseEvent): void {
    if (e.button !== 0) return;
    this.dragging = true;
    this.wasDrag = false;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
    this.dragStartCenterX = this.centerX();
    this.dragStartCenterY = this.centerY();
  }

  @HostListener('window:mousemove', ['$event'])
  onMouseMove(e: MouseEvent): void {
    if (!this.dragging) return;
    const dx = e.clientX - this.dragStartX;
    const dy = e.clientY - this.dragStartY;

    if (Math.abs(dx) > this.dragThreshold || Math.abs(dy) > this.dragThreshold) {
      this.wasDrag = true;
    }

    // viewBox = CSS-пиксели, поэтому kx=ky=1 — экранные пиксели совпадают с viewBox-единицами
    this.centerX.set(this.dragStartCenterX - dx / this.zoom());
    // При движении мыши вниз (dy>0) смотрим севернее
    this.centerY.set(this.dragStartCenterY + dy / this.zoom());
  }

  @HostListener('window:mouseup')
  onMouseUp(): void {
    this.dragging = false;
  }

  // ---------- Клик по карте ----------

  onMapClick(e: MouseEvent): void {
    if (this.wasDrag) {
      this.wasDrag = false;
      return;
    }
    if (this.mode() === 'edit') return;

    const svgPt = this.eventToViewBox(e);
    if (!svgPt) return;

    const gx = +this.screenToGeodeticX(svgPt.x).toFixed(2);
    const gy = +this.screenToGeodeticY(svgPt.y).toFixed(2);

    if (this.mode() === 'create') {
      this.form.update((f) => ({ ...f, x: gx, y: gy }));
    } else {
      this.form.set({ ...this.emptyForm(), x: gx, y: gy });
      this.selectedId.set(null);
      this.mode.set('create');
    }
  }

  // ---------- Клик по точке ----------

  onPointClick(p: Point, e: MouseEvent): void {
    e.stopPropagation();
    if (this.mode() === 'create') return;
    this.selectedId.set(p.id);
    this.mode.set('edit');
    this.form.set({
      number: p.number,
      name: p.name ?? '',
      description: p.description ?? '',
      x: p.x,
      y: p.y,
    });
  }

  // ---------- Форма ----------

  cancelForm(): void {
    this.form.set(this.emptyForm());
    this.selectedId.set(null);
    this.mode.set('view');
    this.actionError.set(null);
  }

  async saveForm(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.actionError.set(null);

    try {
      const req = this.form();
      if (this.mode() === 'create') {
        await this.api.create(req);
      } else {
        await this.api.update(this.selectedId()!, req);
      }
      this.cancelForm();
      this.pointsResource.reload();
    } catch (err: unknown) {
      this.actionError.set(this.errMessage(err, 'Ошибка сохранения'));
    } finally {
      this.saving.set(false);
    }
  }

  async deletePoint(p: Point, e: Event): Promise<void> {
    e.stopPropagation();
    if (!confirm(`Удалить точку №${p.number}?`)) return;

    try {
      await this.api.delete(p.id);
      if (this.selectedId() === p.id) this.cancelForm();
      this.pointsResource.reload();
    } catch (err: unknown) {
      this.actionError.set(this.errMessage(err, 'Ошибка удаления'));
    }
  }

  // ---------- Клавиатура ----------

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.mode() !== 'view') this.cancelForm();
  }

  @HostListener('document:keydown.control.enter')
  onCtrlEnter(): void {
    if (this.mode() !== 'view') void this.saveForm();
  }

  // ---------- helpers ----------

  private emptyForm(): PointRequest {
    return { number: '', name: '', description: '', x: 0, y: 0 };
  }

  private eventToViewBox(e: MouseEvent): DOMPoint | null {
    const svg = this.svgRef.nativeElement;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    return pt.matrixTransform(ctm.inverse());
  }

  private resourceError(): string | null {
    const e = this.pointsResource.error();
    if (!e) return null;
    return e.message ?? 'Не удалось загрузить точки';
  }

  private errMessage(err: unknown, fallback: string): string {
    const anyErr = err as { error?: { title?: string; message?: string }; message?: string };
    return anyErr?.error?.title ?? anyErr?.error?.message ?? anyErr?.message ?? fallback;
  }
}
