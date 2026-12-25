/** Точка геодезической карты. */
export interface Point {
  id: number;
  number: string;
  name: string;
  description: string;
  /** Геодезическая X (восток). */
  x: number;
  /** Геодезическая Y (север, растёт вверх). */
  y: number;
  tileX: number;
  tileY: number;
  createdAt: string;
  updatedAt: string;
}

/** Запрос на создание/обновление точки. */
export interface PointRequest {
  number: string;
  name: string;
  description: string;
  x: number;
  y: number;
}

/** Прямоугольник в геодезических координатах. */
export interface BboxQuery {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  limit?: number;
}
