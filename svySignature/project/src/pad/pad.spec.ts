import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { provideZonelessChangeDetection } from '@angular/core';
import { ServoyPublicTestingModule } from '@servoy/public';

import { Pad } from './pad';
import SignaturePad from 'signature_pad';

// ---------------------------------------------------------------------------
// Pad wraps the signature_pad library (npm, v5) around the canvas
// in its own view. jsdom has no canvas implementation, so getContext() is replaced by a
// fake 2d context; the library itself runs for real, its drawing calls go to the fake.
// ---------------------------------------------------------------------------

describe('Pad', () => {
    let component: Pad;
    let fixture: ComponentFixture<Pad>;
    let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;
    let context: { scale: ReturnType<typeof vi.fn>; fillRect: ReturnType<typeof vi.fn>; clearRect: ReturnType<typeof vi.fn>; drawImage: ReturnType<typeof vi.fn>; fillStyle: any };

    async function create(inputs: Record<string, unknown> = {}) {
        fixture = TestBed.createComponent(Pad);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('servoyApi', {
            getMarkupId: vi.fn().mockReturnValue('test-pad'),
            trustAsHtml: vi.fn(),
            registerComponent: vi.fn(),
            unRegisterComponent: vi.fn(),
        });
        for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
        fixture.detectChanges();
        await fixture.whenStable();
    }

    // typed loosely: the tests also read the private canvas and spy on internals
    const pad = () => (component as any)._signaturePad as any;
    const canvas = () => component.getNativeElement().querySelector('canvas') as HTMLCanvasElement;

    function drawDot() {
        canvas().dispatchEvent(new PointerEvent('pointerdown', { buttons: 1, pointerId: 1 }));
        window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
    }

    beforeEach(async () => {
        originalGetContext = HTMLCanvasElement.prototype.getContext;
        context = { scale: vi.fn(), fillStyle: null, fillRect: vi.fn(), clearRect: vi.fn(), drawImage: vi.fn() };
        Object.assign(context, { beginPath: vi.fn(), moveTo: vi.fn(), arc: vi.fn(), closePath: vi.fn(), fill: vi.fn() });
        HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(context) as any;

        await TestBed.configureTestingModule({
            imports: [Pad, ServoyPublicTestingModule],
            providers: [provideZonelessChangeDetection()],
        }).compileComponents();
    });

    afterEach(() => {
        fixture?.destroy();
        HTMLCanvasElement.prototype.getContext = originalGetContext;
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('should create', async () => {
        await create();
        expect(component).toBeTruthy();
    });

    it('should return a valid native element from getNativeElement()', async () => {
        await create();
        expect(component.getNativeElement()).toBeInstanceOf(HTMLElement);
        expect(component.getNativeElement().id).toBe('test-pad-wrapper');
    });

    it('should resolve the canvas from its own view and initialize the signature pad', async () => {
        await create();
        expect(canvas()).toBeInstanceOf(HTMLCanvasElement);
        expect(canvas().id).toBe('test-pad');
        expect(pad()).toBeInstanceOf(SignaturePad);
        expect(pad().canvas).toBe(canvas());
    });

    it('should apply servoyAttributes on the native element', async () => {
        await create();
        fixture.componentRef.setInput('servoyAttributes', { 'data-testid': 'my-pad' });
        fixture.detectChanges();
        await fixture.whenStable();
        expect(component.getNativeElement().getAttribute('data-testid')).toBe('my-pad');
    });

    it('passes the model options to the signature pad', async () => {
        await create({
            dotSize: 3, minWidth: 1, maxWidth: 4, throttle: 20, minDistance: 6,
            backgroundColor: 'rgb(255,255,255)', penColor: 'blue', velocityFilterWeight: 0.5, styleClass: 'my-pad'
        });
        const p: any = pad();
        expect(p.dotSize).toBe(3);
        expect(p.minWidth).toBe(1);
        expect(p.maxWidth).toBe(4);
        expect(p.throttle).toBe(20);
        expect(p.minDistance).toBe(6);
        expect(p.backgroundColor).toBe('rgb(255,255,255)');
        expect(p.penColor).toBe('blue');
        expect(p.velocityFilterWeight).toBe(0.5);
        expect(canvas().classList.contains('my-pad')).toBe(true);
        expect(component.getNativeElement().classList.contains('my-pad')).toBe(true);
    });

    it('recreates the pad on a model change and switches the old one off', async () => {
        await create({ penColor: 'black' });
        const first = pad();
        const off = vi.spyOn(first, 'off');

        fixture.componentRef.setInput('penColor', 'red');
        fixture.detectChanges();
        await fixture.whenStable();

        expect(off).toHaveBeenCalled();
        expect(pad()).not.toBe(first);
        expect((pad() as any).penColor).toBe('red');
    });

    it('blocks drawing when initially disabled and after changing options', async () => {
        const onBegin = vi.fn();
        await create({ enabled: false, onBegin });
        drawDot();
        expect(pad().isEmpty()).toBe(true);

        fixture.componentRef.setInput('penColor', 'red');
        fixture.detectChanges();
        drawDot();
        expect(pad().isEmpty()).toBe(true);
        expect(onBegin).not.toHaveBeenCalled();
    });

    it('keeps existing strokes when disabling and re-enabling drawing', async () => {
        await create();
        drawDot();
        expect(pad().toData()).toHaveLength(1);
        const stroke = pad().toData()[0];

        fixture.componentRef.setInput('enabled', false);
        fixture.detectChanges();
        drawDot();
        expect(pad().toData()).toEqual([stroke]);

        fixture.componentRef.setInput('enabled', true);
        fixture.detectChanges();
        drawDot();
        expect(pad().toData()).toHaveLength(2);
    });

    it('registers onBegin and onEnd as stroke listeners', async () => {
        const onBegin = vi.fn();
        const onEnd = vi.fn();
        await create({ onBegin, onEnd });

        pad().dispatchEvent(new CustomEvent('beginStroke'));
        pad().dispatchEvent(new CustomEvent('endStroke'));
        expect(onBegin).toHaveBeenCalledTimes(1);
        expect(onEnd).toHaveBeenCalledTimes(1);
    });

    it('scales the canvas to the device pixel ratio and keeps the drawing on resize', async () => {
        await create();
        vi.spyOn(canvas(), 'offsetWidth', 'get').mockReturnValue(200);
        vi.spyOn(canvas(), 'offsetHeight', 'get').mockReturnValue(100);
        const original = window.devicePixelRatio;
        Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
        const data = [{ points: [{ x: 1, y: 2, pressure: 0.5, time: 1 }] }];
        vi.spyOn(pad(), 'toData').mockReturnValue(data as any);
        const fromData = vi.spyOn(pad(), 'fromData').mockImplementation(() => undefined);
        try {
            window.dispatchEvent(new Event('resize'));
            expect(canvas().width).toBe(400);
            expect(canvas().height).toBe(200);
            expect(context.scale).toHaveBeenCalledWith(2, 2);
            expect(fromData).toHaveBeenCalledWith(data);
        } finally {
            Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: original });
        }
    });

    it('skips the resize when the canvas has no 2d context', async () => {
        await create();
        HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(null) as any;
        const toData = vi.spyOn(pad(), 'toData');
        window.dispatchEvent(new Event('resize'));
        expect(toData).not.toHaveBeenCalled();
    });

    it('getDataUrl returns the image and restores the strokes afterwards', async () => {
        vi.useFakeTimers();
        await create();
        const data = [{ points: [] }];
        vi.spyOn(pad(), 'toData').mockReturnValue(data as any);
        vi.spyOn(pad(), 'toDataURL').mockReturnValue('data:image/jpeg;base64,AAA');
        const fromData = vi.spyOn(pad(), 'fromData').mockImplementation(() => undefined);

        expect(component.getDataUrl('image/jpeg')).toBe('data:image/jpeg;base64,AAA');
        expect(pad().toDataURL).toHaveBeenCalledWith('image/jpeg');
        expect(fromData).not.toHaveBeenCalled();
        vi.advanceTimersByTime(500);
        expect(fromData).toHaveBeenCalledWith(data);
    });

    it('setDataUrl and clear delegate to the signature pad', async () => {
        await create();
        const fromDataURL = vi.spyOn(pad(), 'fromDataURL').mockResolvedValue(undefined);
        const clear = vi.spyOn(pad(), 'clear');

        await component.setDataUrl('data:image/png;base64,AAA');
        expect(fromDataURL).toHaveBeenCalledWith('data:image/png;base64,AAA');
        component.clear();
        expect(clear).toHaveBeenCalled();
    });

    it('removes the resize listener and switches the pad off on destroy', async () => {
        await create();
        const off = vi.spyOn(pad(), 'off');
        const toData = vi.spyOn(pad(), 'toData');
        fixture.destroy();
        expect(off).toHaveBeenCalled();
        window.dispatchEvent(new Event('resize'));
        expect(toData).not.toHaveBeenCalled();
    });
});
