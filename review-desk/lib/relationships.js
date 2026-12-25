// Deterministic relationship graph for the ReviewDesk evidence panel.
// No model calls: every node and edge is derived from the frozen claim snapshot.
// Shared-address / common-director indicators are highlighted when the claim carries
// an explicit related-party indicator (for example A03 in the controlled gold set).

function slug(value) {
  const text = String(value || 'unknown')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return text || 'unknown';
}

export function buildRelationships(claim = {}) {
  const claimId = claim.claim_id || 'CLAIM';
  const nodes = [];
  const edges = [];
  const sharedHighlights = [];

  const claimNodeId = `claim:${slug(claimId)}`;
  nodes.push({
    id: claimNodeId,
    type: 'claim',
    label: claimId,
    sublabel: 'Claim under review',
    shared: false,
  });

  if (claim.vendor) {
    const vendorId = `vendor:${slug(claim.vendor)}`;
    nodes.push({
      id: vendorId,
      type: 'vendor',
      label: claim.vendor,
      sublabel: 'Vendor / counterparty',
      shared: false,
    });
    edges.push({ from: claimNodeId, to: vendorId, kind: 'vendor', label: 'vendor', shared: false });
  }

  if (claim.approver) {
    const approverId = `approver:${slug(claim.approver)}`;
    nodes.push({
      id: approverId,
      type: 'approver',
      label: claim.approver,
      sublabel: 'Approver on the claim',
      shared: false,
    });
    edges.push({ from: claimNodeId, to: approverId, kind: 'approver', label: 'approved by', shared: false });
  }

  if (claim.submitted_by) {
    const submitterId = `submitter:${slug(claim.submitted_by)}`;
    nodes.push({
      id: submitterId,
      type: 'submitter',
      label: claim.submitted_by,
      sublabel: 'Submitted by',
      shared: false,
    });
    edges.push({ from: claimNodeId, to: submitterId, kind: 'submitter', label: 'submitted by', shared: false });
  }

  if (claim.related_party_indicator === true) {
    const vendorId = claim.vendor ? `vendor:${slug(claim.vendor)}` : claimNodeId;
    const sharedNodes = [
      { suffix: 'shared-address', label: 'Shared address', sublabel: 'Registered address overlap' },
      { suffix: 'common-director', label: 'Common director', sublabel: 'Director overlap' },
    ];
    for (const shared of sharedNodes) {
      const id = `shared:${shared.suffix}`;
      nodes.push({
        id,
        type: 'shared',
        label: shared.label,
        sublabel: shared.sublabel,
        shared: true,
      });
      edges.push({
        from: vendorId,
        to: id,
        kind: 'shared_indicator',
        label: shared.suffix === 'shared-address' ? 'shares address with' : 'shares director with',
        shared: true,
      });
      sharedHighlights.push(id);
    }
  }

  return { nodes, edges, shared_highlights: sharedHighlights };
}

/**
 * Simple deterministic layout for the SVG evidence graph. Keeps the claim on the left,
 * vendor top-right, people bottom-right and any shared-indicator nodes on the far right
 * (or bottom) so highlighted relations remain readable at 1600x1000.
 */
export function layoutRelationships(relationships, width = 780, height = 210) {
  const nodes = relationships?.nodes || [];
  const edges = relationships?.edges || [];
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const placed = new Map();
  const padX = 84;
  const padY = 42;

  const columns = [
    ['claim'],
    ['vendor', 'submitter'],
    ['approver', 'shared'],
  ];

  const known = new Set(columns.flat());
  const colX = (index) => padX + index * ((width - padX * 2) / 2);
  columns.forEach((types, colIndex) => {
    const items = nodes.filter(
      (node) => types.includes(node.type) || (colIndex === columns.length - 1 && !known.has(node.type))
    );
    items.forEach((node, rowIndex) => {
      const total = items.length;
      const x = colX(colIndex);
      const usable = height - padY * 2;
      const y = total === 1 ? padY + usable * 0.5 : padY + (usable * rowIndex) / (total - 1);
      placed.set(node.id, { ...node, x, y });
    });
  });

  const edgeLines = edges
    .map((edge) => {
      const from = placed.get(edge.from);
      const to = placed.get(edge.to);
      if (!from || !to) return null;
      return { ...edge, x1: from.x, y1: from.y, x2: to.x, y2: to.y };
    })
    .filter(Boolean);

  return {
    width,
    height,
    nodes: Array.from(placed.values()),
    edges: edgeLines,
  };
}