const userService = require('../services/userService');
const { t } = require('../i18n');

class UserController {
  /**
   * Get permissions for a specific user
   * GET /api/users/:userId/permissions
   */
  async getUserPermissions(req, res) {
    const { userId } = req.params;

    if (!userId) {
      return res.status(400).json({ success: false, message: t('User ID is required.') });
    }

    try {
      const permissions = await userService.getUserPermissions(userId);
      return res.json({
        success: true,
        userId,
        permissions
      });
    } catch (error) {
      console.error(`Failed loading permissions for user ${userId}:`, error);
      return res.status(500).json({
        success: false,
        message: t('Failed to retrieve permissions.'),
        error: error.message
      });
    }
  }

  /**
   * Update/Save permissions for a specific user
   * PUT /api/users/:userId/permissions
   */
  async saveUserPermissions(req, res) {
    const { userId } = req.params;
    const { permissions } = req.body;

    if (!userId) {
      return res.status(400).json({ success: false, message: t('User ID is required.') });
    }

    if (!Array.isArray(permissions)) {
      return res.status(400).json({ success: false, message: t('Permissions payload must be an array.') });
    }

    try {
      await userService.saveUserPermissions(userId, permissions);
      return res.json({
        success: true,
        message: t('Permissions updated successfully.')
      });
    } catch (error) {
      console.error(`Failed saving permissions for user ${userId}:`, error);
      return res.status(500).json({
        success: false,
        message: t('Failed to update permissions.'),
        error: error.message
      });
    }
  }
}

module.exports = new UserController();