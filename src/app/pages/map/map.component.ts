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
  /** Радиус прилипания к существующей точке в экранных пикселях. */
  readonly SNAP_RADIUS_PX = 15;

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

  /** Точка под курсором в геодезических координатах (для preview линии). */
  readonly cursorGeo = signal<Vertex | null>(null);

  /** Существующая точка, к которой сейчас примагничен курсор. */
  readonly snapPoint = signal<Point | null>(null);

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

  /** Атрибут points для SVG-превью линии: нарисованные вершины + курсор/снап. */
  readonly draftPointsAttr = computed(() => {
    const verts = this.drawVertices();
    const preview = this.cursorGeo();
    const list = preview ? [...verts, preview] : verts;
    if (list.length === 0) return '';
    return list
      .map((v) => `${this.geodeticToScreenX(v.x)},${this.geodeticToScreenY(v.y)}`)
      .join(' ');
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

  /** Ищет ближайшую существующую точку в пределах радиуса прилипания. */
  private findSnapPoint(sx: number, sy: number): Point | null {
    let best: Point | null = null;
    let bestDist = this.SNAP_RADIUS_PX;

    for (const p of this.points()) {
      const px = this.geodeticToScreenX(p.x);
      const py = this.geodeticToScreenY(p.y);
      const dist = Math.hypot(px - sx, py - sy);
      if (dist <= bestDist) {
        bestDist = dist;
        best = p;
      }
    }
    return best;
  }

  /** Обновляет позицию курсора и точку прилипания для режима рисования. */
  private updateDrawCursor(e: MouseEvent): void {
    if (this.mode() !== 'draw' || this.dragging) {
      this.cursorGeo.set(null);
      this.snapPoint.set(null);
      return;
    }

    const svgPt = this.eventToViewBox(e);
    if (!svgPt) {
      this.cursorGeo.set(null);
      this.snapPoint.set(null);
      return;
    }

    const inside =
      svgPt.x >= 0 && svgPt.x <= this.viewBoxW() && svgPt.y >= 0 && svgPt.y <= this.viewBoxH();

    if (!inside) {
      this.cursorGeo.set(null);
      this.snapPoint.set(null);
      return;
    }

    const snap = this.findSnapPoint(svgPt.x, svgPt.y);
    if (snap) {
      this.snapPoint.set(snap);
      this.cursorGeo.set({ x: snap.x, y: snap.y, z: snap.z ?? 0 });
      return;
    }

    this.snapPoint.set(null);
    this.cursorGeo.set({
      x: +this.screenToGeodeticX(svgPt.x).toFixed(2),
      y: +this.screenToGeodeticY(svgPt.y).toFixed(2),
      z: 0,
    });
  }

  /** Добавляет вершину в черновик линии без дублирования подряд идущих. */
  private addDrawVertex(v: Vertex): void {
    const existing = this.drawVertices();
    const last = existing[existing.length - 1];
    if (last && this.sameVertex(last, v)) {
      return;
    }
    this.drawVertices.set([...existing, v]);
  }

  private sameVertex(a: Vertex, b: Vertex): boolean {
    const eps = 1e-6;
    return Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps && Math.abs(a.z - b.z) < eps;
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

    // После изменения масштаба пересчитываем прилипание под курсором
    this.updateDrawCursor(e);
  }

  zoomIn(): void {
    this.zoom.update((z) => Math.min(50, z * 1.5));
    this.cursorGeo.set(null);
    this.snapPoint.set(null);
  }

  zoomOut(): void {
    this.zoom.update((z) => Math.max(0.05, z / 1.5));
    this.cursorGeo.set(null);
    this.snapPoint.set(null);
  }

  resetZoom(): void {
    this.zoom.set(1);
    this.centerX.set(350);
    this.centerY.set(300);
    this.cursorGeo.set(null);
    this.snapPoint.set(null);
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
    if (this.dragging) {
      const dx = e.clientX - this.dragStartX;
      const dy = e.clientY - this.dragStartY;

      if (Math.abs(dx) > this.dragThreshold || Math.abs(dy) > this.dragThreshold) {
        this.wasDrag = true;
      }

      this.centerX.set(this.dragStartCenterX - dx / this.zoom());
      this.centerY.set(this.dragStartCenterY + dy / this.zoom());
      this.cursorGeo.set(null);
      this.snapPoint.set(null);
      return;
    }

    this.updateDrawCursor(e);
  }

  @HostListener('window:mouseup')
  onMouseUp(): void {
    this.dragging = false;
  }

  onMapMouseLeave(): void {
    this.cursorGeo.set(null);
    this.snapPoint.set(null);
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
      // Рисование линии: приоритет — прилипание к существующей точке
      const snap = this.findSnapPoint(svgPt.x, svgPt.y);
      if (snap) {
        this.addDrawVertex({ x: snap.x, y: snap.y, z: snap.z ?? 0 });
      } else {
        this.addDrawVertex({ x: gx, y: gy, z: 0 });
      }
      this.updateDrawCursor(e);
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
    // В draw-режиме клик по точке пробрасываем в onMapClick,
    // где сработает snap и добавится вершина с точными (x, y, z).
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
    this.cursorGeo.set(null);
    this.snapPoint.set(null);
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
