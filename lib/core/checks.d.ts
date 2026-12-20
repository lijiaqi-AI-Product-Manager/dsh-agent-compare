import { type PrepareProjectProcess } from './project-process.ts';
import type { BrowserCheck, CheckResult, ChecksSpec } from './types.ts';
export declare const CHECK_CONCURRENCY = 3;
export declare function runCommandChecks(dir: string, spec: ChecksSpec, signal?: AbortSignal, prepare?: PrepareProjectProcess): Promise<CheckResult[]>;
interface PwLocator {
    count(): Promise<number>;
    first(): PwLocator;
    fill(text: string, opts: {
        timeout: number;
    }): Promise<void>;
    click(opts: {
        timeout: number;
    }): Promise<void>;
    press(key: string, opts: {
        timeout: number;
    }): Promise<void>;
    waitFor(opts: {
        state: 'visible';
        timeout: number;
    }): Promise<void>;
}
interface PwPage {
    on(event: 'console', cb: (m: {
        type(): string;
        text(): string;
        location(): {
            url: string;
        };
    }) => void): void;
    on(event: 'pageerror', cb: (e: Error) => void): void;
    goto(url: string, opts: {
        waitUntil: string;
        timeout: number;
    }): Promise<unknown>;
    waitForSelector(sel: string, opts: {
        timeout: number;
    }): Promise<unknown>;
    waitForFunction(predicate: (text: string) => boolean, text: string, options: {
        timeout: number;
        polling: number;
    }): Promise<unknown>;
    screenshot(opts: {
        path: string;
        fullPage: boolean;
    }): Promise<unknown>;
    locator(sel: string): PwLocator;
    setViewportSize(size: {
        width: number;
        height: number;
    }): Promise<void>;
    waitForTimeout(ms: number): Promise<void>;
}
interface PwBrowser {
    isConnected?(): boolean;
    newContext(opts: {
        viewport: {
            width: number;
            height: number;
        };
    }): Promise<{
        newPage(): Promise<PwPage>;
        close(): Promise<void>;
    }>;
    close(): Promise<void>;
}
export type SharedBrowser = PwBrowser;
export declare function launchBrowser(): Promise<{
    browser: PwBrowser;
    channel: string;
} | {
    error: string;
}>;
export declare function runBrowserCheck(url: string, check: BrowserCheck, screenshotFile: string, sharedBrowser?: PwBrowser): Promise<CheckResult & {
    screenshot?: string;
    mobileScreenshot?: string;
}>;
export declare function checksScore(results: readonly CheckResult[] | undefined): number | undefined;
export {};
