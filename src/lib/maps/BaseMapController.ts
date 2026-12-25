/**
 * Shared map controller base (MapLibre GL JS, see ./maplibre.ts).
 * `mapInstance` is a maplibre-gl Map once a subclass has initialised it.
 */
import type { MLMap } from "./maplibre";

export interface MapCoordinates {
  latitude: number;
  longitude: number;
}

export abstract class BaseMapController {
  protected mapInstance: MLMap | null = null;
  protected container: HTMLElement | null = null;
  protected isDestroyed = false;

  constructor(protected options: { zoom?: number; minZoom?: number; maxZoom?: number } = {}) {}

  public abstract initialize(container: HTMLElement, initialCoords: MapCoordinates): Promise<void>;

  public panTo(coords: MapCoordinates, duration = 0.4): void {
    if (!this.mapInstance || this.isDestroyed) return;
    this.mapInstance.easeTo({ center: [coords.longitude, coords.latitude], duration: duration * 1000 });
  }

  public setView(coords: MapCoordinates, zoom?: number): void {
    if (!this.mapInstance || this.isDestroyed) return;
    this.mapInstance.easeTo({ center: [coords.longitude, coords.latitude], zoom: zoom ?? this.options.zoom ?? 15, duration: 400 });
  }

  public zoomIn(): void {
    if (!this.mapInstance || this.isDestroyed) return;
    this.mapInstance.zoomIn();
  }

  public zoomOut(): void {
    if (!this.mapInstance || this.isDestroyed) return;
    this.mapInstance.zoomOut();
  }

  /** Recompute the canvas size (MapLibre also follows container resizes on its own). */
  public invalidateSize(): void {
    if (!this.mapInstance || this.isDestroyed) return;
    this.mapInstance.resize();
  }

  /** Removes the map, its markers, popups and listeners. Subclasses abort their requests first. */
  public destroy(): void {
    this.isDestroyed = true;
    try {
      this.mapInstance?.remove();
    } catch {
      // Already removed.
    }
    this.mapInstance = null;
    this.container = null;
  }
}
