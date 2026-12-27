import { t } from '../../../i18n';

// Format width string (e.g. 50 -> "50%", "33.3" -> "33.3%")
const formatColumnWidth = (width, columnCount) => {
    const fallback = `${100 / Math.max(1, columnCount)}%`;

    if (typeof width === 'number') return `${width}%`;
    if (typeof width === 'string') {
        if (width.endsWith('%')) return width;
        const num = parseFloat(width);
        return !isNaN(num) ? `${num}%` : fallback;
    }
    return fallback;
};

const getLayoutFieldKey = (fieldItem) => String(
    typeof fieldItem === 'string'
        ? fieldItem
        : (fieldItem.name || fieldItem.field || fieldItem.key || '')
).toLowerCase();

const buildColumnMap = (rawColumns) => {
    const map = new Map();
    rawColumns.forEach((col) => {
        const key = String(col.name || col.field || col.key || '').toLowerCase();
        if (key) map.set(key, col);
    });
    return map;
};

/**
 * A layout config holds two views of the record form:
 *   tabs        - the desktop layout (grid column containers with percentage widths)
 *   mobileTabs  - the optional phone layout (one full-width column per tab)
 * Phones use mobileTabs when it is configured, and the desktop layout stacked into one column otherwise.
 */
export const hasMobileLayout = (layoutObj) => Array.isArray(layoutObj?.mobileTabs) && layoutObj.mobileTabs.length > 0;

/**
 * Builds the tab/column/field structure for the record form from the saved layout config.
 * - `mobile` picks the phone layout when the module has one.
 * - Layout entries that no longer map to a registered field are skipped.
 * - Registered fields missing from the layout are appended to the first tab.
 */
export const buildRecordLayout = (layoutConfig, rawColumns, tableName, { mobile = false } = {}) => {
    const rawColMap = buildColumnMap(rawColumns);
    const layoutObj = layoutConfig?.layout || layoutConfig || {};
    const useMobileTabs = mobile && hasMobileLayout(layoutObj);
    const tabsConfig = (useMobileTabs ? layoutObj.mobileTabs : layoutObj.tabs) || [];
    const allFields = [];

    const tabs = tabsConfig.map((tab, tabIdx) => {
        const columns = tab.columns || [];

        // Programmatic tabs render a custom view component instead of fields
        if (tab.isProgrammatic) {
            return {
                id: tab.id || `tab_${tabIdx}`,
                title: tab.title ? t(tab.title) : t('Tab {tabIdx}', { tabIdx: tabIdx + 1 }),
                isProgrammatic: true,
                componentName: tab.componentName || '',
                columns: []
            };
        }

        return {
            id: tab.id || `tab_${tabIdx}`,
            title: tab.title ? t(tab.title) : t('Tab {tabIdx}', { tabIdx: tabIdx + 1 }),
            columns: columns.map((col) => {
                const fields = (col.fields || []).map((fieldItem) => {
                    const key = getLayoutFieldKey(fieldItem);
                    if (!key) return null;

                    const matchedRawCol = rawColMap.get(key);
                    if (!matchedRawCol) {
                        console.warn(`[RecordDrawer] Layout field "${key}" is not registered on ${tableName}, skipping.`);
                        return null;
                    }

                    const mergedField = {
                        ...matchedRawCol,
                        ...(typeof fieldItem === 'object' ? fieldItem : {}),
                        name: matchedRawCol.name || key,
                        label: matchedRawCol.label || matchedRawCol.name || key,
                        type: matchedRawCol.type || 'VARCHAR',
                        isReadOnly: matchedRawCol.isReadOnly || false,
                        hidden: matchedRawCol.hidden || false
                    };

                    allFields.push(mergedField);
                    return mergedField;
                }).filter(Boolean);

                // The mobile layout is a single column, whatever width was stored
                const width = useMobileTabs ? '100%' : formatColumnWidth(col.width, columns.length);
                return { width, fields };
            })
        };
    });

    // Registered fields missing from the layout (e.g. added after the layout was saved)
    const placedKeys = new Set(allFields.map((f) => String(f.name).toLowerCase()));
    const unplacedFields = [];
    rawColMap.forEach((rawCol, key) => {
        if (key === 'id' || placedKeys.has(key) || rawCol.hidden) return;
        const field = { ...rawCol, label: rawCol.label || rawCol.name, type: rawCol.type || 'VARCHAR' };
        unplacedFields.push(field);
        allFields.push(field);
    });

    if (unplacedFields.length > 0) {
        const firstTab = tabs.find((tab) => !tab.isProgrammatic);
        if (!firstTab) {
            tabs.unshift({ id: 'tab_details', title: t('Details'), columns: [{ width: '100%', fields: unplacedFields }] });
        } else {
            // Append to the shortest column of the first field tab
            if (firstTab.columns.length === 0) {
                firstTab.columns.push({ width: '100%', fields: [] });
            }
            const target = firstTab.columns.reduce((min, c) => (c.fields.length < min.fields.length ? c : min));
            target.fields.push(...unplacedFields);
        }
    }

    return {
        tabs,
        fields: allFields.filter((col) => !col.hidden)
    };
};
