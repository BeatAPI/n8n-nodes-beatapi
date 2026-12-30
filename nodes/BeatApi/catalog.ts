import type { ILoadOptionsFunctions, INodePropertyOptions } from 'n8n-workflow';

const api = 'https://api.beatapi.io';

// The credential evaluator cannot construct URL objects. Share a strict HTTPS
// allowlist with it, admitting DNS names only (no IP literals or localhost).
export const gatewayPattern = new RegExp(
	[
		/^https:\/\/(?!direct\.beatapi\.io(?:[/:]|$))/, // Chat routes here automatically.
		/(?=[^/:]{1,253}(?:[/:]|$))/, // Total hostname length.
		/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+/, // DNS labels.
		/(?!localhost(?:[/:]|$))[a-z][a-z0-9-]{0,61}[a-z0-9]/, // Non-numeric suffix.
		/(?::(?:[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5]))?/, // 1–65535.
		/(?:\/[a-z0-9_-]+)*\/?$/, // Optional gateway prefix.
	]
		.map((part) => part.source)
		.join(''),
	'i',
);

export function baseUrl(base: string, chat: boolean): string {
	const url = base.trim();
	if (!gatewayPattern.test(url)) return '';
	try {
		const parsed = new URL(url);
		const normalized = parsed.origin + parsed.pathname.replace(/\/$/, '');
		return chat && normalized === api ? 'https://direct.beatapi.io' : normalized;
	} catch {
		return '';
	}
}

export async function chatModels(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const credentials = await this.getCredentials('beatApiApi');
	const base = baseUrl(String(credentials.baseUrl), true);
	if (base) {
		try {
			const response: { data: Array<{ id: string; owned_by?: string }> } =
				await this.helpers.httpRequestWithAuthentication.call(this, 'beatApiApi', {
					method: 'GET',
					url: base + '/v1/models',
					json: true,
					timeout: 10000,
					disableFollowRedirect: true,
				});
			const ids = response.data
				.filter(
					(m) =>
						m.owned_by !== 'anthropic' &&
						typeof m.id === 'string' &&
						m.id &&
						!m.id.endsWith('-tts'),
				)
				.map((m) => m.id);
			if (ids.length) return [...new Set(ids)].sort().map((id) => ({ name: id, value: id }));
		} catch {
			// An unavailable catalog should not prevent manual selection.
		}
	}
	return ['glm-5.3-flash-free', 'glm-5.3'].map((id) => ({ name: id, value: id }));
}

type Kind = 'image' | 'video';
type Group = {
	category: string;
	model: string;
	specs: Array<{ spec: string; beatapiUsd: number }>;
};
type Model = {
	id: string;
	name: string;
	media_type: string;
	input_modes?: string[];
	availability: string;
};

const fallback = {
	image: ['nano-banana-2', 'gpt-image-2', 'mj-v9'],
	video: ['seedance-2.6', 'seedance-2.6-flash', 'muse-video-2'],
};

export async function mediaModels(
	this: ILoadOptionsFunctions,
	kind: Kind,
): Promise<INodePropertyOptions[]> {
	const read = (path: string) =>
		this.helpers.httpRequest({
			url: api + path,
			method: 'GET',
			json: true,
			timeout: 10000,
			disableFollowRedirect: true,
		});
	try {
		// Pricing lists billing variants. Only the media catalog supplies request IDs.
		const [rates, catalog]: [
			{ data: { groups: Group[]; currency: string } },
			{ data: { data: Model[] } },
		] = await Promise.all([read('/v1/pricing'), read('/v1/media/models')]);
		const prices = new Map(
			rates.data.groups.filter((g) => g.category === kind).map((g) => [g.model, g.specs]),
		);
		const options = catalog.data.data
			.filter(
				(m) =>
					m.media_type === kind &&
					m.availability === 'available' &&
					Array.isArray(m.input_modes) &&
					m.input_modes.includes('text') &&
					typeof m.id === 'string' &&
					m.id,
			)
			.map((m) => {
				const example = prices.get(m.name)?.find((s) => s.spec && Number.isFinite(s.beatapiUsd));
				const label = example
					? ' — ' + rates.data.currency + ' ' + example.beatapiUsd + ' / ' + example.spec
					: '';
				return { name: (m.name || m.id) + label, value: m.id };
			});
		if (options.length) return options.sort((a, b) => a.name.localeCompare(b.name));
	} catch {
		// Do not show stale prices when either public endpoint is unavailable.
	}
	return fallback[kind].map((id) => ({ name: id, value: id }));
}
