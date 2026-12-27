const { executeQuery, SQL } = require('../../db');
const moduleService = require('../../services/moduleService');
const relationshipService = require('../../services/relationshipService');
const valueListService = require('../../services/valueListService');
const { hasModulePermission } = require('../../middlewares/authorizeModule');
const ModuleActionError = require('../ModuleActionError');
const { getModuleFields, buildInputs, collectValues, recordLabel, describeValues } = require('../formFields');
const { t } = require('../../i18n');

/*
 * Converts a lead into an account, a contact and an opportunity, in steps:
 *   1. Account      — create one from the lead's company details, link an existing one, or skip
 *   2. Contact      — create one from the lead's personal details, link an existing one, or skip
 *   3. Opportunity  — create one, or skip
 *   4. Review       — everything that will be created, linked and updated, before anything is saved
 * The new records are linked together (opportunity → account, contact → main account, and the
 * accounts/contacts and opportunities/contacts many-to-many links), and the lead records what it
 * became (converted_account / converted_contact / converted_opportunity, converted_at, status).
 * If any part fails, the records created so far are deleted again.
 */

const MODES = {
    new: 'new',
    existing: 'existing',
    skip: 'skip'
};

const ADDRESS_PARTS = ['street', 'city', 'state', 'postal_code', 'country'];

const fullName = (lead) => [lead.first_name, lead.last_name].filter(Boolean).join(' ');

const addDays = (days) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return date;
};

// What each target module gets from the lead: [field, default] in form order
const accountSpecs = (lead) => [
    { name: 'name', default: lead.account_name, required: true },
    { name: 'account_type', default: 'customer' },
    { name: 'industry', default: lead.industry },
    { name: 'website', default: lead.website },
    { name: 'email', default: lead.email },
    { name: 'phone_office', default: lead.phone_work },
    { name: 'annual_revenue', default: lead.annual_revenue },
    { name: 'employees', default: lead.employees },
    ...ADDRESS_PARTS.map((part) => ({ name: `billing_${part}`, default: lead[`primary_${part}`] })),
    { name: 'description', default: lead.description },
    { name: 'assigned_user', default: lead.assigned_user }
];

const contactSpecs = (lead) => [
    { name: 'salutation', default: lead.salutation },
    { name: 'first_name', default: lead.first_name },
    { name: 'last_name', default: lead.last_name, required: true },
    { name: 'title', default: lead.title },
    { name: 'department', default: lead.department },
    { name: 'email', default: lead.email },
    { name: 'phone_work', default: lead.phone_work },
    { name: 'phone_mobile', default: lead.phone_mobile },
    { name: 'lead_source', default: lead.lead_source },
    ...ADDRESS_PARTS.map((part) => ({ name: `mailing_${part}`, default: lead[`primary_${part}`] })),
    { name: 'do_not_call', default: lead.do_not_call },
    { name: 'email_opt_out', default: lead.email_opt_out },
    { name: 'description', default: lead.description },
    { name: 'assigned_user', default: lead.assigned_user }
];

const opportunitySpecs = (lead) => [
    { name: 'name', default: `${lead.account_name || fullName(lead) || t('Lead #{id}', { id: lead.id })} - ${t('Opportunity')}`, required: true },
    { name: 'amount', helperText: t('Expected value of the deal.') },
    { name: 'expected_close_date', default: addDays(30) },
    { name: 'sales_stage', default: 'prospecting' },
    { name: 'probability', default: 10, label: t('Probability (%)') },
    { name: 'opportunity_type', default: 'new_business' },
    { name: 'lead_source', default: lead.lead_source },
    { name: 'next_step' },
    { name: 'description', default: lead.status_description },
    { name: 'assigned_user', default: lead.assigned_user }
];

// The link fields set automatically, so the forms don't offer them
const AUTO_LINK_FIELDS = {
    accounts: [],
    contacts: ['main_account'],
    opportunities: ['account']
};

// Each target: its module, input prefix, labels and form fields
const TARGETS = [
    {
        key: 'account',
        tableName: 'accounts',
        get label() { return t('Account'); },
        specs: accountSpecs,
        modes: [
            { value: MODES.new, get label() { return t('Create a new account'); } },
            { value: MODES.existing, get label() { return t('Link an existing account'); } },
            { value: MODES.skip, get label() { return t('Don\'t create an account'); } }
        ]
    },
    {
        key: 'contact',
        tableName: 'contacts',
        get label() { return t('Contact'); },
        specs: contactSpecs,
        modes: [
            { value: MODES.new, get label() { return t('Create a new contact'); } },
            { value: MODES.existing, get label() { return t('Link an existing contact'); } },
            { value: MODES.skip, get label() { return t('Don\'t create a contact'); } }
        ]
    },
    {
        key: 'opportunity',
        tableName: 'opportunities',
        get label() { return t('Opportunity'); },
        specs: opportunitySpecs,
        modes: [
            { value: MODES.new, get label() { return t('Create a new opportunity'); } },
            { value: MODES.skip, get label() { return t('Don\'t create an opportunity'); } }
        ]
    }
];

const modeKey = (target) => `${target.key}.mode`;
const existingKey = (target) => `${target.key}.existing_id`;
const prefixOf = (target) => `${target.key}.`;

const moduleExists = async (tableName) => (
    (await executeQuery('SELECT 1 FROM registry_modules WHERE table_name = ?', [tableName])).length > 0
);

// Records that look like the lead already exists in a module (same company name / email)
const findMatches = async (lead) => {
    const matches = {};
    if (lead.account_name && await moduleExists('accounts')) {
        const rows = await executeQuery('SELECT id FROM accounts WHERE LOWER(name) = LOWER(?) ORDER BY id', [String(lead.account_name).trim()]);
        matches.account = rows[0]?.id || null;
    }
    if (lead.email && await moduleExists('contacts')) {
        const rows = await executeQuery(
            `SELECT id FROM contacts WHERE email = ? OR ${SQL.inList('?', 'email')} ORDER BY id`,
            [lead.email, lead.email]
        );
        matches.contact = rows[0]?.id || null;
    }
    return matches;
};

const defaultMode = (target, lead, matches) => {
    if (matches[target.key]) return MODES.existing;
    if (target.key === 'account' && !lead.account_name) return MODES.skip;
    return MODES.new;
};

// The form of one target's step: what to do, the existing record to link, or the new record's fields
const targetFields = (target) => async ({ record: lead, user }) => {
    if (!(await moduleExists(target.tableName))) {
        return [];
    }
    const matches = await findMatches(lead);
    const canCreate = hasModulePermission(user, target.tableName, 'create');
    const modes = target.modes.filter((mode) => mode.value !== MODES.new || canCreate);
    const mode = defaultMode(target, lead, matches);

    const moduleFields = await getModuleFields(target.tableName);
    for (const name of AUTO_LINK_FIELDS[target.tableName]) moduleFields.delete(name);

    const fields = [{
        key: modeKey(target),
        label: t('What to do with the {label}', { label: target.label.toLowerCase() }),
        type: 'select',
        options: modes,
        default: modes.some((option) => option.value === mode) ? mode : MODES.skip,
        required: true,
        wide: true,
        helperText: !canCreate ? t('You cannot create {tableName}, so only linking is offered.', { tableName: target.tableName }) : undefined
    }];

    if (target.modes.some((option) => option.value === MODES.existing)) {
        fields.push({
            key: existingKey(target),
            label: t('Existing {label}', { label: target.label }),
            type: 'record',
            relatedTable: target.tableName,
            default: matches[target.key] || '',
            required: true,
            showWhen: { field: modeKey(target), equals: MODES.existing },
            helperText: matches[target.key]
                ? t('A matching {label} was found and selected; pick another one if needed.', { label: target.label.toLowerCase() })
                : t('Pick the {label} to link the lead to.', { label: target.label.toLowerCase() })
        });
    }

    return [
        ...fields,
        ...buildInputs(moduleFields, target.specs(lead), {
            prefix: prefixOf(target),
            showWhen: { field: modeKey(target), equals: MODES.new }
        })
    ];
};

// The record a user may see (team access applies), or null
const readableRecord = async (tableName, id, user) => {
    if (!hasModulePermission(user, tableName, 'read')) return null;
    const { rows } = await moduleService.getModuleDataAndSchema(tableName, [{ field: 'id', operator: '=', value: id }], { user });
    return rows[0] || null;
};

const isConverted = (lead) => Boolean(lead.converted_at || lead.status === 'converted'
    || lead.converted_account || lead.converted_contact || lead.converted_opportunity);

/*
 * Works out what the conversion will do from the submitted inputs, checking everything that can be
 * checked before saving: { account, contact, opportunity, lead, warnings }
 * Each target: { mode, tableName, moduleFields, values (new) | id + label (existing) }
 */
const buildPlan = async ({ record: lead, input, user }) => {
    const plan = { warnings: [] };

    for (const target of TARGETS) {
        if (!(await moduleExists(target.tableName))) {
            plan[target.key] = { mode: MODES.skip, tableName: target.tableName };
            continue;
        }
        const mode = input[modeKey(target)] || MODES.skip;
        if (!target.modes.some((option) => option.value === mode)) {
            throw new ModuleActionError(t('Choose what to do with the {label}.', { label: target.label.toLowerCase() }));
        }
        const moduleFields = await getModuleFields(target.tableName);
        for (const name of AUTO_LINK_FIELDS[target.tableName]) moduleFields.delete(name);
        const step = { mode, tableName: target.tableName, moduleFields };

        if (mode === MODES.new) {
            if (!hasModulePermission(user, target.tableName, 'create')) {
                throw new ModuleActionError(t('You cannot create {tableName}.', { tableName: target.tableName }), 403);
            }
            const { values, missing } = collectValues(moduleFields, input, prefixOf(target));
            if (missing.length) {
                throw new ModuleActionError(t('{label}: fill in {missing}.', { label: target.label, missing: missing.join(', ') }));
            }
            if (target.key === 'opportunity' && values.probability !== undefined
                && (values.probability < 0 || values.probability > 100)) {
                throw new ModuleActionError(t('Opportunity: Probability must be between 0 and 100.'));
            }
            step.values = values;
        } else if (mode === MODES.existing) {
            const id = Number(input[existingKey(target)]);
            const existing = Number.isInteger(id) && id > 0 ? await readableRecord(target.tableName, id, user) : null;
            if (!existing) throw new ModuleActionError(t('Choose the existing {label} to link.', { label: target.label.toLowerCase() }));
            step.id = existing.id;
            step.label = await recordLabel(target.tableName, existing.id);
        }
        plan[target.key] = step;
    }

    if (TARGETS.every((target) => plan[target.key].mode === MODES.skip)) {
        throw new ModuleActionError(t('Choose at least one record to create or link.'));
    }

    // Possible duplicates and loose ends, shown on the review step
    const matches = await findMatches(lead);
    if (isConverted(lead)) {
        plan.warnings.push(t('This lead was already converted. Converting it again creates new records and replaces its conversion links.'));
    }
    if (plan.account.mode === MODES.new && matches.account) {
        plan.warnings.push(t('An account named "{account_name}" already exists (#{account}). Consider linking it instead.', { account_name: lead.account_name, account: matches.account }));
    }
    if (plan.contact.mode === MODES.new && matches.contact) {
        plan.warnings.push(t('A contact with the email {email} already exists (#{contact}). Consider linking it instead.', { email: lead.email, contact: matches.contact }));
    }
    if (plan.opportunity.mode === MODES.new && plan.account.mode === MODES.skip) {
        plan.warnings.push(t('The opportunity will not be linked to an account.'));
    }

    plan.lead = await buildLeadUpdate(plan);
    return plan;
};

// What the lead records about its conversion (only the fields the leads module has)
const buildLeadUpdate = async (plan) => {
    const leadFields = await getModuleFields('leads');
    const update = { fields: leadFields, values: {}, links: {} };

    const linkField = { account: 'converted_account', contact: 'converted_contact', opportunity: 'converted_opportunity' };
    for (const target of TARGETS) {
        if (plan[target.key].mode !== MODES.skip && leadFields.has(linkField[target.key])) {
            update.links[target.key] = linkField[target.key];
        }
    }
    const converted = await executeQuery(
        "SELECT field_type, list_id FROM registry_module_fields WHERE module_table_name = 'leads' AND field_name = 'status'"
    );
    if (converted.length) {
        const { field_type: type, list_id: listId } = converted[0];
        const keys = type === 'LIST' ? ((await valueListService.getItems([listId])).get(listId) || []).map((item) => item.key) : ['converted'];
        if (keys.includes('converted')) update.values.status = 'converted';
    }
    // Read-only fields aren't offered by getModuleFields, so converted_at is checked directly
    const convertedAt = await executeQuery(
        "SELECT 1 FROM registry_module_fields WHERE module_table_name = 'leads' AND field_name = 'converted_at'"
    );
    if (convertedAt.length) update.values.converted_at = new Date();
    return update;
};

const SECTION_SUBTITLES = {
    [MODES.new]: (target, step) => step.values.name ? t('A new {label} will be created: "{name}".', { label: target.label.toLowerCase(), name: step.values.name }) : t('A new {label} will be created.', { label: target.label.toLowerCase() }),
    [MODES.existing]: (target, step) => t('The lead will be linked to the existing {label} "{label2}" (#{id}).', { label: target.label.toLowerCase(), label2: step.label, id: step.id }),
    [MODES.skip]: (target) => t('No {label} will be created or linked.', { label: target.label.toLowerCase() })
};

const preview = async (context) => {
    const plan = await buildPlan(context);
    const sections = [];
    const labelFor = (key) => TARGETS.find((item) => item.key === key).label.toLowerCase();
    const describe = (key) => {
        const step = plan[key];
        if (step.mode === MODES.new) return t('the new {record}', { record: labelFor(key) });
        if (step.mode === MODES.existing) return `"${step.label}" (#${step.id})`;
        return null;
    };

    for (const target of TARGETS) {
        const step = plan[target.key];
        const items = step.mode === MODES.new ? await describeValues(step.moduleFields, step.values) : [];
        if (step.mode === MODES.new || step.mode === MODES.existing) {
            if (target.key === 'contact' && describe('account')) {
                items.push({ label: t('Linked to account'), value: step.mode === MODES.new
                    ? t('{account} (also its main account)', { account: describe('account') })
                    : describe('account') });
            }
            if (target.key === 'opportunity') {
                if (describe('account')) items.push({ label: t('Account'), value: describe('account') });
                if (describe('contact')) items.push({ label: t('Linked to contact'), value: describe('contact') });
            }
        }
        sections.push({
            title: target.label,
            status: step.mode === MODES.new ? 'create' : step.mode === MODES.existing ? 'link' : 'skip',
            subtitle: SECTION_SUBTITLES[step.mode](target, step),
            items
        });
    }

    const leadItems = [];
    if (plan.lead.values.status) leadItems.push({ label: t('Status'), value: t('Converted') });
    if (plan.lead.values.converted_at) leadItems.push({ label: t('Converted At'), value: t('Now') });
    for (const [key, field] of Object.entries(plan.lead.links)) {
        leadItems.push({ label: plan.lead.fields.get(field)?.label || field, value: describe(key) });
    }
    sections.push({
        title: t('Lead'),
        status: 'update',
        subtitle: t('"{record}" will be marked as converted.', { record: fullName(context.record) || t('Lead #{recordId}', { recordId: context.recordId }) }),
        items: leadItems
    });

    return { sections, warnings: plan.warnings };
};

// Links two records through their many-to-many relationship, when the modules have one
const linkManyToMany = async (tableA, idA, tableB, idB, user) => {
    const rels = await executeQuery(
        `SELECT * FROM registry_relationships WHERE rel_type = 'many_to_many'
         AND ((primary_table = ? AND related_table = ?) OR (primary_table = ? AND related_table = ?))`,
        [tableA, tableB, tableB, tableA]
    );
    if (!rels.length) return false;
    const rel = rels[0];
    if (rel.primary_table === tableA) await relationshipService.linkRecords(rel, 'primary', idA, idB, user);
    else await relationshipService.linkRecords(rel, 'primary', idB, idA, user);
    return true;
};

const run = async (context) => {
    const { recordId, user } = context;
    const plan = await buildPlan(context);
    const created = [];
    const ids = {};

    const create = async (target, values) => {
        const result = await moduleService.insertModuleRecord(target.tableName, values, { user });
        created.push({ tableName: target.tableName, id: result.insertId });
        return result.insertId;
    };

    try {
        for (const target of TARGETS) {
            const step = plan[target.key];
            if (step.mode === MODES.existing) ids[target.key] = step.id;
            if (step.mode !== MODES.new) continue;

            const values = { ...step.values };
            if (target.key === 'contact' && ids.account) values.main_account = ids.account;
            if (target.key === 'opportunity' && ids.account) values.account = ids.account;
            ids[target.key] = await create(target, values);
        }

        if (ids.account && ids.contact) await linkManyToMany('accounts', ids.account, 'contacts', ids.contact, user);
        if (ids.opportunity && ids.contact) await linkManyToMany('opportunities', ids.opportunity, 'contacts', ids.contact, user);

        const leadValues = { ...plan.lead.values };
        for (const [key, field] of Object.entries(plan.lead.links)) leadValues[field] = ids[key];
        if (Object.keys(leadValues).length) await moduleService.updateModuleRecord('leads', recordId, leadValues, { user });
    } catch (err) {
        // Nothing half-done stays behind: the records created by this conversion are removed again
        for (const record of created.reverse()) {
            try {
                await moduleService.deleteModuleRecord(record.tableName, record.id);
            } catch (cleanupErr) {
                console.error(`Lead conversion: could not remove ${record.tableName} #${record.id}:`, cleanupErr);
            }
        }
        if (err instanceof ModuleActionError) throw err;
        console.error(`Lead #${recordId} conversion failed:`, err);
        throw new ModuleActionError(t('The lead was not converted: {message}', { message: err.message }));
    }

    const results = [];
    for (const target of TARGETS) {
        const step = plan[target.key];
        if (step.mode === MODES.skip) continue;
        const id = ids[target.key];
        results.push({
            label: target.label,
            status: 'success',
            detail: step.mode === MODES.new
                ? t('Created "{value}" (#{id}).', { value: await recordLabel(target.tableName, id), id })
                : t('Linked to "{label}" (#{id}).', { label: step.label, id }),
            record: { tableName: target.tableName, id }
        });
    }

    const createdCount = created.length;
    return {
        message: createdCount === 1 ? (results.length > createdCount ? t('Lead converted: {createdCount} record created, {count} linked.', { createdCount, count: results.length - createdCount }) : t('Lead converted: {createdCount} record created.', { createdCount })) : (results.length > createdCount ? t('Lead converted: {createdCount} records created, {count} linked.', { createdCount, count: results.length - createdCount }) : t('Lead converted: {createdCount} records created.', { createdCount })),
        results
    };
};

module.exports = {
    key: 'convert_lead',
    get name() { return t('Convert Lead'); },
    get description() {
        return t('Turns this lead into an account, a contact and an opportunity. Check the details in each step; nothing is saved until you confirm on the review step.');
    },
    icon: 'convert',
    scope: 'record',
    get submitLabel() { return t('Convert Lead'); },
    adminOnly: false,
    permission: 'update',

    steps: TARGETS.map((target) => ({
        key: target.key,
        get title() { return target.label; },
        get description() {
            return {
                account: t('The company of the lead. Create it from the lead details, or link the lead to an account you already have.'),
                contact: t('The person of the lead. Create a contact from the lead details, or link an existing contact.'),
                opportunity: t('The potential deal with this lead, linked to the account and contact above.')
            }[target.key];
        },
        fields: targetFields(target)
    })),

    preview,
    run
};
