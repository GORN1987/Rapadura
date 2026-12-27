// Load environment variables before anything reads process.env at require time
require('dotenv').config();

const app = require('./app');
const { runSystemSetup } = require('./services/systemSetup');
const workflowScheduler = require('./services/workflowScheduler');
const translationService = require('./services/translationService');

const port = process.env.PORT || 5000;

// System modules (users, teams), team memberships and record teams must exist before serving requests
runSystemSetup()
    .then(() => {
        app.listen(port, () => {
            console.log(`🚀 Server running on http://localhost:${port}`);
        });
        // Runs the workflow steps waiting on timers once they are due
        workflowScheduler.start();
        translationService.startRefreshing();
    })
    .catch((err) => {
        console.error('System setup failed:', err);
        process.exit(1);
    });
