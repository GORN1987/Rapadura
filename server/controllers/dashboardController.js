const { executeQuery } = require('../db');
const { STANDARD_DASHLETS } = require('../services/standardLayouts');
const { t } = require('../i18n');

class DashboardController {
    
    // GET /api/dashboards - Fetch all dashboards and active preference
    async getAllDashboards(req, res) {
        try {
            const userId = req.user?.id || 'default_user';

            // 1. Fetch user's dashboards
            let rows = await executeQuery(
                'SELECT id, user_id, title, dashlets_config FROM user_dashboards WHERE user_id = ? ORDER BY id ASC',
                [userId]
            );

            // 2. Fetch user's saved active dashboard preference
            const userRows = await executeQuery(
                'SELECT active_dashboard_id FROM users WHERE id = ?',
                [userId]
            );
            const activeDashboardId = userRows.length > 0 ? userRows[0].active_dashboard_id : null;

            // 3. Auto-create initial "Main Dashboard" (standard dashlets) if none exist
            if (rows.length === 0) {
                const insertResult = await executeQuery(
                    'INSERT INTO user_dashboards (user_id, title, dashlets_config) VALUES (?, ?, ?)',
                    [userId, 'Main Dashboard', JSON.stringify(STANDARD_DASHLETS)]
                );

                rows = [{
                    id: insertResult.insertId,
                    user_id: userId,
                    title: 'Main Dashboard',
                    dashlets_config: STANDARD_DASHLETS
                }];
            }

            const dashboards = rows.map(row => ({
                id: row.id,
                title: row.title,
                dashlets: typeof row.dashlets_config === 'string' 
                    ? JSON.parse(row.dashlets_config || '[]') 
                    : (row.dashlets_config || [])
            }));

            return res.status(200).json({
                success: true,
                dashboards,
                activeDashboardId // Return persisted ID to frontend
            });
        } catch (error) {
            console.error("Error loading dashboards:", error);
            return res.status(500).json({ success: false, message: t('Failed to retrieve dashboards.') });
        }
    }

    // PUT /api/dashboards/active - Persist active dashboard selection
    async setActiveDashboard(req, res) {
        const userId = req.user?.id || 'default_user';
        const { dashboardId } = req.body;

        try {
            await executeQuery(
                'UPDATE users SET active_dashboard_id = ? WHERE id = ?',
                [dashboardId, userId]
            );
            return res.json({ success: true, message: t('Active dashboard updated.') });
        } catch (error) {
            console.error('Failed to update active dashboard preference:', error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    // POST /api/dashboards - Create new dashboard
    async createDashboard(req, res) {
        const userId = req.user?.id || 'default_user';
        const { title, dashlets = [] } = req.body;

        if (!title) {
            return res.status(400).json({ success: false, message: t('Dashboard title is required.') });
        }

        try {
            const result = await executeQuery(
                'INSERT INTO user_dashboards (user_id, title, dashlets_config) VALUES (?, ?, ?)',
                [userId, title, JSON.stringify(dashlets)]
            );
            return res.json({ success: true, id: result.insertId, title, dashlets });
        } catch (error) {
            console.error('Failed to create dashboard:', error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    // PUT /api/dashboards/:id - Save dashlets and layout for a specific dashboard
    async updateDashboard(req, res) {
        const userId = req.user?.id || 'default_user';
        const { id } = req.params;
        const { title, dashlets } = req.body;

        try {
            await executeQuery(
                'UPDATE user_dashboards SET title = COALESCE(?, title), dashlets_config = ? WHERE id = ? AND user_id = ?',
                [title, JSON.stringify(dashlets || []), id, userId]
            );
            return res.json({ success: true, message: t('Dashboard layout updated successfully.') });
        } catch (error) {
            console.error('Failed to update dashboard:', error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }
}

module.exports = new DashboardController();