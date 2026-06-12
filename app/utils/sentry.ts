import { GestureRootView } from '@nativescript-community/gesturehandler';
import * as SentryType from '@nativescript-community/sentry';
import { Application, NavigatedData, Page, Trace, TraceErrorHandler } from '@nativescript/core';
import { install } from '@shared/utils/logging';

export let Sentry: typeof SentryType;
export let isSentryEnabled = false;

const REDACTED = '[Filtered]';
const SENSITIVE_KEY_PATTERN = /(?:authorization|cookie|dsn|email|jwt|password|secret|token|api[_-]?key|private[_-]?key)/i;
const SENTRY_METADATA_STRING_KEYS = new Set([
    'dist',
    'environment',
    'event_id',
    'level',
    'logger',
    'platform',
    'release',
    'server_name',
    'timestamp',
    'transaction'
]);
const SENSITIVE_VALUE_PATTERNS: Array<[RegExp, string]> = [
    [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, REDACTED],
    [/\b(bearer|basic)\s+[a-z0-9._~+/-]+=*/gi, `$1 ${REDACTED}`],
    [/https:\/\/[^@\s]+@o\d+\.ingest(?:\.[a-z]+)?\.sentry\.io\/\d+/gi, `https://${REDACTED}@sentry.io/${REDACTED}`],
    [/(password|passwd|token|secret|authorization|cookie|api[_-]?key|private[_-]?key)=([^&\s]+)/gi, `$1=${REDACTED}`]
];

function scrubString(value: string) {
    return SENSITIVE_VALUE_PATTERNS.reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), value);
}

function scrubSentryValue(value, depth = 0, currentKey = '') {
    if (depth > 5 || value === null || value === undefined) {
        return value;
    }
    if (typeof value === 'string') {
        if (SENTRY_METADATA_STRING_KEYS.has(currentKey)) {
            return value;
        }
        return scrubString(value);
    }
    if (typeof value !== 'object') {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => scrubSentryValue(item, depth + 1, currentKey));
    }
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => {
            if (SENSITIVE_KEY_PATTERN.test(key) && !SENTRY_METADATA_STRING_KEYS.has(key)) {
                return [key, REDACTED];
            }
            return [key, scrubSentryValue(item, depth + 1, key)];
        })
    );
}

export async function startSentry() {
    try {
        if (SENTRY_ENABLED) {
            Sentry = await import('@nativescript-community/sentry');
            Sentry.init({
                debug: DEV_LOG,
                dsn: SENTRY_DSN,
                appPrefix: '~/',
                // appPrefix: SENTRY_PREFIX,
                release: `${__APP_ID__}@${__ANDROID__ ? 'android' : 'ios'}${__ANDROID__ ? (PLAY_STORE_BUILD ? '.playstore' : '.fdroid') : ''}@${__APP_VERSION__}+${__APP_BUILD_NUMBER__}`,
                dist: `${__APP_BUILD_NUMBER__}.${__ANDROID__ ? 'android' : 'ios'}${__ANDROID__ ? (PLAY_STORE_BUILD ? '.playstore' : '.fdroid') : ''}`,
                environment: PRODUCTION ? 'production' : 'development',
                sendDefaultPii: false,
                beforeSend: (event) => scrubSentryValue(event),
                // colnoOffset: 4,
                disabledNativeIntegrations: ['io.sentry.android.fragment.FragmentLifecycleIntegration'], // Android
                flushSendEvent: true,
                enableNativeCrashHandling: true,
                enableCrashHandler: true, // iOS
                attachScreenshot: false,
                attachViewHierarchy: false,
                enableUIViewControllerTracing: false,
                enableUserInteractionTracing: false,
                enableAutoBreadcrumbTracking: false,
                enableFragmentLifecycleBreadcrumbs: false,
                enableAutoFragmentLifecycleTracing: false,
                enableAppLifecycleBreadcrumbs: false
            });
            Sentry.setTags({
                app_flavor: 'documentscanner',
                distribution: __ANDROID__ ? (PLAY_STORE_BUILD ? 'playstore' : 'fdroid') : 'ios',
                platform: __ANDROID__ ? 'android' : 'ios',
                portal: 'geniuscount'
            });
            install();
            const errorHandler: TraceErrorHandler = {
                handlerError(err) {
                    Sentry.captureException(err);
                }
            };
            Application.on(Application.uncaughtErrorEvent, (event) => {
                Sentry.captureException(event.error);
            });
            Application.on(Application.discardedErrorEvent, (event) => {
                Sentry.captureException(event.error);
            });
            Trace.setErrorHandler(errorHandler);
            isSentryEnabled = true;

            function createNavigatioTransaction(object, isBackNavigation, customMessage?: string) {
                Sentry.addBreadcrumb({
                    category: 'navigation',
                    type: 'navigation',
                    // We assume that context.name is the name of the route.
                    message: customMessage ? customMessage + ` ${object}` : `Navigation to ${object}`,
                    data: {
                        isBackNavigation,
                        // from: `${(event.object as Page).frame?.currentPage}`,
                        to: `${object}`
                    }
                });
            }
            Page.on('navigatingTo', (event: NavigatedData) => createNavigatioTransaction(event.object, event.isBackNavigation));
            Page.on('showingModally', (event: NavigatedData) => createNavigatioTransaction(event.object, false, 'Navigation to Modal'));
            Page.on('closingModally', (event: NavigatedData) => createNavigatioTransaction(event.object, true, 'Closing modal'));
            GestureRootView.on('shownInBottomSheet', (event: NavigatedData) => createNavigatioTransaction(event.object, false, 'Opening BottomSheet'));
            GestureRootView.on('closedBottomSheet', (event: NavigatedData) => createNavigatioTransaction(event.object, true, 'Closing BottomSheet'));
        }
    } catch (err) {
        console.error('startSentry', err, err['stack']);
    }
}
