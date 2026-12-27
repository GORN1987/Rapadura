const { executeQuery } = require('../db');
const { t } = require('../i18n');

/*
 * Team-based record visibility.
 *
 *  - `teams` is a system module; the "Global" team (teams.is_global = 1) can't be deleted.
 *  - Users belong to teams through the system many-to-many relationship teams ↔ users
 *    (join table: lhs_id = team, rhs_id = user), so the user record shows a Teams subpanel.
 *  - Records of every non-system module are linked to one or more teams in `record_teams`.
 *  - Non-admin users only see / change records sharing at least one team with them.
 *    Admins and system modules (users, teams) are not team-scoped.
 */

const TEAMS_TABLE = 'teams';
const TEAMS_FIELD = 'teams';
const GLOBAL_TEAM_NAME = 'Global';

const isAdminUser = (user) => Boolean(user?.is_admin || user?.isAdmin || user?.role === 'admin');

const toPositiveInt = (value) => {
    const num = Number(typeof value === 'object' && value !== null ? value.id : value);
    return Number.isInteger(num) && num > 0 ? num : null;
};

class TeamService {
    constructor() {
        this.membershipTable = null;
        this.globalTeamId = null;
    }

    // Join table of the system teams ↔ users relationship (set up by systemSetup)
    async getMembershipTable() {
        if (this.membershipTable) return this.membershipTable;
        const rows = await executeQuery(
            `SELECT join_table FROM registry_relationships
             WHERE is_system = 1 AND rel_type = 'many_to_many' AND primary_table = ? AND related_table = 'users'
             LIMIT 1`,
            [TEAMS_TABLE]
        );
        if (!rows.length || !rows[0].join_table) throw new Error(t('Team membership relationship is not configured.'));
        this.membershipTable = rows[0].join_table;
        return this.membershipTable;
    }

    async getGlobalTeamId() {
        if (this.globalTeamId) return this.globalTeamId;
        const rows = await executeQuery(`SELECT id FROM \`${TEAMS_TABLE}\` WHERE is_global = 1 ORDER BY id LIMIT 1`);
        if (!rows.length) throw new Error(t('The Global team is missing.'));
        this.globalTeamId = rows[0].id;
        return this.globalTeamId;
    }

    // Records of non-system modules carry teams; system modules (users, teams) don't
    async isTeamScoped(tableName) {
        const rows = await executeQuery('SELECT is_system FROM registry_modules WHERE table_name = ?', [tableName]);
        return rows.length > 0 && !rows[0].is_system;
    }

    async getAllTeams() {
        return executeQuery(`SELECT id, name FROM \`${TEAMS_TABLE}\` ORDER BY is_global DESC, name ASC`);
    }

    async getUserTeamIds(userId) {
        const membership = await this.getMembershipTable();
        const rows = await executeQuery(`SELECT lhs_id AS teamId FROM \`${membership}\` WHERE rhs_id = ?`, [userId]);
        return rows.map((row) => row.teamId);
    }

    async addUserToGlobalTeam(userId) {
        const id = toPositiveInt(userId);
        if (!id) return;
        const membership = await this.getMembershipTable();
        await executeQuery(`INSERT IGNORE INTO \`${membership}\` (lhs_id, rhs_id) VALUES (?, ?)`, [await this.getGlobalTeamId(), id]);
    }

    /**
     * SQL condition restricting `tableName` rows to the ones `user` may access, or null when unrestricted.
     * `idColumn` is the (already quoted) id column of the outer query.
     */
    async buildAccessFilter(tableName, user, idColumn = '`id`') {
        if (isAdminUser(user) || !(await this.isTeamScoped(tableName))) return null;

        const userId = toPositiveInt(user?.id);
        if (!userId) return { sql: '1 = 0', params: [] };

        const membership = await this.getMembershipTable();
        return {
            sql: `${idColumn} IN (
                SELECT rt.record_id FROM record_teams rt
                JOIN \`${membership}\` m ON m.lhs_id = rt.team_id
                WHERE rt.module_table = ? AND m.rhs_id = ?
            )`,
            params: [tableName, userId]
        };
    }

    async canAccessRecord(tableName, recordId, user) {
        const filter = await this.buildAccessFilter(tableName, user, 'id');
        if (!filter) return true;
        const rows = await executeQuery(
            `SELECT 1 FROM \`${tableName}\` WHERE id = ? AND ${filter.sql} LIMIT 1`,
            [recordId, ...filter.params]
        );
        return rows.length > 0;
    }

    // Map of record id -> [{ id, name }]
    async getRecordTeams(tableName, recordIds) {
        const result = new Map(recordIds.map((id) => [id, []]));
        if (!recordIds.length) return result;

        const rows = await executeQuery(
            `SELECT rt.record_id AS recordId, t.id, t.name
             FROM record_teams rt JOIN \`${TEAMS_TABLE}\` t ON t.id = rt.team_id
             WHERE rt.module_table = ? AND rt.record_id IN (?)
             ORDER BY t.is_global DESC, t.name ASC`,
            [tableName, recordIds]
        );
        rows.forEach((row) => result.get(row.recordId)?.push({ id: row.id, name: row.name }));
        return result;
    }

    // Accepts team ids or { id } objects; an empty selection falls back to the Global team
    async setRecordTeams(tableName, recordId, teams) {
        const requested = [...new Set((Array.isArray(teams) ? teams : []).map(toPositiveInt).filter(Boolean))];

        let teamIds = [];
        if (requested.length) {
            const existing = await executeQuery(`SELECT id FROM \`${TEAMS_TABLE}\` WHERE id IN (?)`, [requested]);
            teamIds = existing.map((row) => row.id);
            if (teamIds.length !== requested.length) throw new Error(t('One or more selected teams do not exist.'));
        } else {
            teamIds = [await this.getGlobalTeamId()];
        }

        await executeQuery('DELETE FROM record_teams WHERE module_table = ? AND record_id = ?', [tableName, recordId]);
        await executeQuery(
            'INSERT INTO record_teams (module_table, record_id, team_id) VALUES ?',
            [teamIds.map((teamId) => [tableName, recordId, teamId])]
        );
    }

    async deleteRecordTeams(tableName, recordId) {
        await executeQuery('DELETE FROM record_teams WHERE module_table = ? AND record_id = ?', [tableName, recordId]);
    }

    // The virtual "teams" column listed with the registered fields of team-scoped modules
    getTeamsColumn() {
        return {
            name: TEAMS_FIELD,
            type: 'TEAMS',
            label: t('Teams'),
            isRelationship: false,
            relatedTable: TEAMS_TABLE,
            isRequired: false,
            isReadOnly: false,
            isVirtual: true,
            showInList: true
        };
    }
}

const teamService = new TeamService();
teamService.TEAMS_TABLE = TEAMS_TABLE;
teamService.TEAMS_FIELD = TEAMS_FIELD;
teamService.GLOBAL_TEAM_NAME = GLOBAL_TEAM_NAME;
teamService.isAdminUser = isAdminUser;

module.exports = teamService;
