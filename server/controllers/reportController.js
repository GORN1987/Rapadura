const reportService = require('../services/reportService');
const { executeQuery } = require('../db');
const { t } = require('../i18n');

const PREVIEW_LIMIT = 25;

// Invalid definitions and permission problems are the caller's fault: report them as 400s
const sendError = (res, error, context) => {
    if (error instanceof reportService.ReportError || error instanceof SyntaxError) {
        return res.status(400).json({ success: false, message: error.message });
    }
    console.error(`${context}:`, error);
    return res.status(500).json({ success: false, message: `${context}.` });
};

const formatReport = (row) => {
    const config = reportService.configFromRow(row);
    return {
        id: row.id,
        name: row.name,
        module_name: row.module_name,
        report_type: config.type,
        config
    };
};

const readPayload = (body = {}) => ({
    name: String(body.name || '').trim() || 'Untitled Report',
    config: body.config
});

class ReportController {
    // GET /api/reports/schema/:tableName — fields of the module and of its related modules
    async getSchema(req, res) {
        try {
            const schema = await reportService.getReportSchema(req.params.tableName, req.user);
            return res.json({ success: true, ...reportService.toClientSchema(schema) });
        } catch (error) {
            return sendError(res, error, t('Failed loading report fields'));
        }
    }

    // POST /api/reports/preview { config } — runs an unsaved definition on a few rows
    async preview(req, res) {
        try {
            const { columns, rows } = await reportService.run(req.body?.config, req.user, { limit: PREVIEW_LIMIT });
            return res.json({ success: true, columns, rows });
        } catch (error) {
            return sendError(res, error, t('Failed previewing report'));
        }
    }

    async list(req, res) {
        try {
            const rows = await executeQuery('SELECT * FROM saved_reports ORDER BY id DESC');
            return res.json({ success: true, reports: rows.map(formatReport) });
        } catch (error) {
            return sendError(res, error, t('Failed to fetch reports'));
        }
    }

    async execute(req, res) {
        try {
            const rows = await executeQuery('SELECT * FROM saved_reports WHERE id = ?', [req.params.id]);
            if (!rows.length) return res.status(404).json({ success: false, message: t('Report not found') });

            const report = formatReport(rows[0]);
            const result = await reportService.run(report.config, req.user);
            return res.json({ success: true, report, columns: result.columns, rows: result.rows, data: result.rows });
        } catch (error) {
            return sendError(res, error, t('Failed executing report'));
        }
    }

    async create(req, res) {
        try {
            const { name, config } = readPayload(req.body);
            // Compiling validates the definition and the caller's access to every module it uses
            const { config: normalized } = await reportService.buildQuery(config, req.user);

            const result = await executeQuery(
                `INSERT INTO saved_reports (name, module_name, report_type, report_config, chart_type, selected_columns, filters)
                 VALUES (?, ?, ?, ?, ?, '[]', '[]')`,
                [name, normalized.module, normalized.type, JSON.stringify(normalized), normalized.chart]
            );
            return res.status(201).json({ success: true, id: result.insertId });
        } catch (error) {
            return sendError(res, error, t('Failed to save report'));
        }
    }

    async update(req, res) {
        try {
            const { name, config } = readPayload(req.body);
            const { config: normalized } = await reportService.buildQuery(config, req.user);

            // Legacy columns are cleared: report_config is now the definition
            const result = await executeQuery(
                `UPDATE saved_reports
                 SET name = ?, module_name = ?, report_type = ?, report_config = ?, chart_type = ?,
                     selected_columns = '[]', filters = '[]', group_by_column = NULL,
                     aggregate_function = 'NONE', aggregate_column = NULL
                 WHERE id = ?`,
                [name, normalized.module, normalized.type, JSON.stringify(normalized), normalized.chart, req.params.id]
            );
            if (!result.affectedRows) return res.status(404).json({ success: false, message: t('Report not found') });
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to update report'));
        }
    }

    async remove(req, res) {
        try {
            await executeQuery('DELETE FROM saved_reports WHERE id = ?', [req.params.id]);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to delete report'));
        }
    }
}

const controller = new ReportController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(ReportController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;
