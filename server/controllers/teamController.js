const teamService = require('../services/teamService');
const { t } = require('../i18n');

class TeamController {
    // GET /api/teams/options — every team, for the "Teams" field picker (any signed-in user)
    async getOptions(req, res) {
        try {
            const teams = await teamService.getAllTeams();
            return res.json({ success: true, teams });
        } catch (error) {
            console.error('Failed loading team options:', error);
            return res.status(500).json({ success: false, message: t('Failed to load teams.') });
        }
    }
}

module.exports = new TeamController();
