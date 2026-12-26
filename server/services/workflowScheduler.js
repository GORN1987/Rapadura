const workflowService = require('./workflowService');
const workflowRunService = require('./workflowRunService');

/*
 * Polls the shared workflow queue (see workflowService) and runs the steps after the timers that are
 * due. Every server instance runs a scheduler; each due item is claimed by one of them only.
 *
 * WORKFLOW_QUEUE_POLL_SECONDS sets how often the queue is read (default 15 seconds), so a timer ends
 * up to that much later than set.
 */

const DEFAULT_POLL_SECONDS = 15;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

let lastPrune = 0;

let timer = null;
let busy = false;

const pollInterval = () => {
    const seconds = Number(process.env.WORKFLOW_QUEUE_POLL_SECONDS);
    return (Number.isFinite(seconds) && seconds >= 1 ? seconds : DEFAULT_POLL_SECONDS) * 1000;
};

// One pass over the queue: runs every item due now, one after another
const tick = async () => {
    if (busy) return;
    busy = true;
    try {
        await workflowService.releaseStaleItems();
        // Old finished runs leave the history, once an hour
        if (Date.now() - lastPrune > PRUNE_INTERVAL_MS) {
            lastPrune = Date.now();
            await workflowRunService.prune();
        }
        // Items finished in this pass leave the queue, so new due items show up on the next read
        for (let ids = await workflowService.dueItemIds(); ids.length; ids = await workflowService.dueItemIds()) {
            let claimedAny = false;
            for (const id of ids) {
                const item = await workflowService.claim(id);
                if (!item) continue;
                claimedAny = true;
                await workflowService.processItem(item);
            }
            // Every due item was taken by other servers
            if (!claimedAny) break;
        }
    } catch (err) {
        console.error('Workflow queue poll failed:', err);
    } finally {
        busy = false;
    }
};

const start = () => {
    if (timer) return;
    timer = setInterval(tick, pollInterval());
    // Doesn't keep the process alive by itself
    timer.unref?.();
    setImmediate(tick);
};

const stop = () => {
    clearInterval(timer);
    timer = null;
};

module.exports = { start, stop, tick };
