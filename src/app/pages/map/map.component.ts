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
import { PolylineApiService } from '../../core/api/polyline-api.service';
import {
  Point,
  PointRequest,
  BboxQuery,
  Polyline,
  PolylineRequest,
  Vertex,
} from '../../core/models';

type Mode = 'view' | 'create' | 'edit' | 'draw';

@Component({
  selector: 'app-map',
  imports: [FormsModule, DecimalPipe],
  templateUrl: './map.component.html',
  styleUrl: './map.component.css',
})
export class MapComponent {
  private readonly api = inject(PointApiService);
  private readonly polyApi = inject(PolylineApiService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('svg', { static: true }) svgRef!: ElementRef<SVGSVGElement>;
  @ViewChild('mapContainer', { static: true }) mapContainerRef!: ElementRef<HTMLDivElement>;

  // ---------- Размеры viewBox (в CSS-пикселях) ----------
  readonly viewBoxW = signal(800);
  readonly viewBoxH = signal(600);

  // ---------- Карта ----------
  readonly centerX = signal(350);
  readonly centerY = signal(300);
  readonly zoom = signal(1);

  // ---------- UI-состояние ----------
  readonly mode = signal<Mode>('view');
  readonly selectedId = signal<number | null>(null);
  readonly selectedPolylineId = signal<number | null>(null);
  readonly form = signal<PointRequest>(this.emptyForm());
  readonly polyForm = signal<PolylineRequest>(this.emptyPolyForm());
  readonly drawVertices = signal<Vertex[]>([]);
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

  private readonly polylinesResource = httpResource<Polyline[]>(() => this.polyApi.listUrl, {
    defaultValue: [],
  });

  readonly points = computed(() => this.pointsResource.value() ?? []);
  readonly polylines = computed(() => this.polylinesResource.value() ?? []);
  readonly loading = computed(() => this.pointsResource.isLoading());
  readonly error = computed(() => this.actionError() ?? this.resourceError());

  readonly selectedPoint = computed<Point | null>(() => {
    const id = this.selectedId();
    return id === null ? null : (this.points().find((p) => p.id === id) ?? null);
  });

  readonly selectedPolyline = computed<Polyline | null>(() => {
    const id = this.selectedPolylineId();
    return id === null ? null : (this.polylines().find((l) => l.id === id) ?? null);
  });

  // ---------- Адаптивная сетка ----------
  private readonly gridStep = computed<number>(() => {
    const targetPx = 100;
    const rawWorld = targetPx / this.zoom();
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

    // ResizeObserver: viewBox = реальные пиксели контейнера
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

  // ---------- Отрисовка линий ----------

  /** Преобразует вершины линии в строку для SVG-атрибута points. Null-safe. */
  polylinePointsAttr(pl: Polyline): string {
    if (!pl.vertices || pl.vertices.length === 0) return '';
    return pl.vertices
      .map((v) => `${this.geodeticToScreenX(v.x)},${this.geodeticToScreenY(v.y)}`)
      .join(' ');
  }

  // ---------- Zoom / pan ----------

  onWheel(e: WheelEvent): void {
    e.preventDefault();
    const svgPt = this.eventToViewBox(e);
    if (!svgPt) return;

    const gxBefore = this.screenToGeodeticX(svgPt.x);
    const gyBefore = this.screenToGeodeticY(svgPt.y);

    const newZoom = Math.max(0.05, Math.min(50, this.zoom() * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    this.zoom.set(newZoom);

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

    this.centerX.set(this.dragStartCenterX - dx / this.zoom());
    this.centerY.set(this.dragStartCenterY + dy / this.zoom());
  }

  @HostListener('window:mouseup')
  onMouseUp(): void {
    this.dragging = false;
  }

  // ---------- Клик по карте ----------

  onMapClick(e: MouseEvent): void {
    // Сначала обрабатываем drag — если было панорамирование, клик игнорируем
    if (this.wasDrag) {
      this.wasDrag = false;
      return;
    }
    // В edit-режиме клик по пустому месту ничего не делает
    if (this.mode() === 'edit') return;

    const svgPt = this.eventToViewBox(e);
    if (!svgPt) return;

    const gx = +this.screenToGeodeticX(svgPt.x).toFixed(2);
    const gy = +this.screenToGeodeticY(svgPt.y).toFixed(2);

    if (this.mode() === 'create') {
      // Уже в форме новой точки — просто обновляем координаты
      this.form.update((f) => ({ ...f, x: gx, y: gy }));
    } else if (this.mode() === 'draw') {
      // Рисование линии — добавляем вершину
      this.drawVertices.update((arr) => [...arr, { x: gx, y: gy, z: 0 }]);
    } else {
      // view → создаём новую точку
      this.form.set({ ...this.emptyForm(), x: gx, y: gy });
      this.selectedId.set(null);
      this.selectedPolylineId.set(null);
      this.mode.set('create');
    }
  }

  // ---------- Клик по точке ----------

  onPointClick(p: Point, e: MouseEvent): void {
    // В draw-режиме НЕ перехватываем событие — оно должно дойти до onMapClick
    // и добавить вершину в эту точку.
    if (this.mode() === 'draw') return;

    // После панорамирования клик по точке не считается выбором
    if (this.wasDrag) return;

    e.stopPropagation();

    // В create-режиме клик по точке подставляет её координаты в форму
    if (this.mode() === 'create') {
      this.form.update((f) => ({ ...f, x: p.x, y: p.y, z: p.z ?? 0 }));
      return;
    }

    // view / edit → переключаемся на эту точку
    this.selectedId.set(p.id);
    this.selectedPolylineId.set(null);
    this.mode.set('edit');
    this.form.set({
      number: p.number,
      name: p.name ?? '',
      description: p.description ?? '',
      x: p.x,
      y: p.y,
      z: p.z ?? 0,
    });
  }

  // ---------- Клик по линии ----------

  onPolylineClick(pl: Polyline, e: MouseEvent): void {
    // В draw-режиме пропускаем наверх — onMapClick добавит вершину
    if (this.mode() === 'draw') return;

    if (this.wasDrag) return;

    e.stopPropagation();
    if (this.mode() === 'create') return;

    this.selectedPolylineId.set(pl.id);
    this.selectedId.set(null);
    this.polyForm.set({
      name: pl.name,
      description: pl.description ?? '',
      closed: pl.closed,
      vertices: (pl.vertices ?? []).map((v) => ({ ...v })),
    });
    this.mode.set('edit');
  }

  // ---------- Режим рисования ----------

  startDrawLine(): void {
    this.cancelForm();
    this.drawVertices.set([]);
    this.polyForm.set(this.emptyPolyForm());
    this.mode.set('draw');
  }

  finishDrawLine(): void {
    if (this.drawVertices().length < 2) {
      this.actionError.set('Нужно минимум 2 вершины, чтобы создать линию');
      return;
    }
    void this.savePolyline();
  }

  undoDrawVertex(): void {
    this.drawVertices.update((arr) => arr.slice(0, -1));
  }

  cancelForm(): void {
    this.form.set(this.emptyForm());
    this.polyForm.set(this.emptyPolyForm());
    this.drawVertices.set([]);
    this.selectedId.set(null);
    this.selectedPolylineId.set(null);
    this.mode.set('view');
    this.actionError.set(null);
  }

  // ---------- Сохранение ----------

  async saveForm(): Promise<void> {
    if (this.saving()) return;
    if (!this.form().number?.trim()) {
      this.actionError.set('Укажите номер точки');
      return;
    }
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
      this.actionError.set(this.errMessage(err, 'Ошибка сохранения точки'));
    } finally {
      this.saving.set(false);
    }
  }

  async savePolyline(): Promise<void> {
    if (this.saving()) return;

    // Проверяем имя до set(saving) — чтобы не залипало
    if (!this.polyForm().name?.trim()) {
      this.actionError.set('Укажите название линии');
      return;
    }

    this.saving.set(true);
    this.actionError.set(null);

    try {
      if (this.mode() === 'draw') {
        const req: PolylineRequest = {
          ...this.polyForm(),
          vertices: this.drawVertices(),
        };
        await this.polyApi.create(req);
      } else if (this.selectedPolylineId() !== null) {
        await this.polyApi.update(this.selectedPolylineId()!, this.polyForm());
      }
      this.cancelForm();
      this.polylinesResource.reload();
    } catch (err: unknown) {
      this.actionError.set(this.errMessage(err, 'Ошибка сохранения линии'));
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
      this.actionError.set(this.errMessage(err, 'Ошибка удаления точки'));
    }
  }

  async deletePolyline(pl: Polyline, e: Event): Promise<void> {
    e.stopPropagation();
    if (!confirm(`Удалить линию «${pl.name}»?`)) return;

    try {
      await this.polyApi.delete(pl.id);
      if (this.selectedPolylineId() === pl.id) this.cancelForm();
      this.polylinesResource.reload();
    } catch (err: unknown) {
      this.actionError.set(this.errMessage(err, 'Ошибка удаления линии'));
    }
  }

  // ---------- Клавиатура ----------

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.mode() !== 'view') this.cancelForm();
  }

  @HostListener('document:keydown.control.enter')
  onCtrlEnter(): void {
    if (this.mode() === 'view') return;
    if (this.mode() === 'draw') {
      this.finishDrawLine();
    } else {
      void this.saveForm();
    }
  }

  // ---------- helpers ----------

  private emptyForm(): PointRequest {
    return { number: '', name: '', description: '', x: 0, y: 0, z: 0 };
  }

  private emptyPolyForm(): PolylineRequest {
    return { name: '', description: '', closed: false, vertices: [] };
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
    return e.message ?? 'Не удалось загрузить данные';
  }

  private errMessage(err: unknown, fallback: string): string {
    const anyErr = err as { error?: { title?: string; message?: string }; message?: string };
    return anyErr?.error?.title ?? anyErr?.error?.message ?? anyErr?.message ?? fallback;
  }
}
