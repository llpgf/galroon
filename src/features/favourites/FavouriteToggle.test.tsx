import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ api: vi.fn(), readApi: vi.fn(), toast: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../core/api', () => mock);
vi.mock('../../ui/Feedback', () => ({ useToast: () => mock.toast }));
import { mount } from '../../core/testRender';
import { FavouriteToggle } from './FavouriteToggle';

let page: ReturnType<typeof mount>;
const heart = () => page.all(node => node.type === 'button')[0];
beforeEach(() => {
  vi.clearAllMocks();
  mock.readApi.mockResolvedValue({ favourite: false });
});
afterEach(() => page.unmount());

it('waits for the answer, marks at once and takes it back when Core refuses', async () => {
  let answer = (_: { favourite: boolean }) => {};
  mock.readApi.mockReturnValue(new Promise(resolve => (answer = resolve)));
  page = mount(<FavouriteToggle id="c1" canWrite />);
  await page.settle();
  expect(heart().props.disabled).toBe(true);
  answer({ favourite: false });
  await page.settle();
  expect(heart().props).toMatchObject({ disabled: false, 'aria-pressed': false });
  let refuse = (_: Error) => {};
  mock.api.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
  heart().props.onClick();
  await page.settle();
  expect(heart().props['aria-pressed']).toBe(true);
  refuse(new Error('Read only'));
  await page.settle();
  expect(mock.api).toHaveBeenCalledWith('/favourites/c1', { favourite: true });
  expect(heart().props['aria-pressed']).toBe(false);
  expect(mock.toast).toHaveBeenCalledWith('Read only');
});
it('only shows the mark to those who may not change it', async () => {
  page = mount(<FavouriteToggle id="c1" canWrite={false} />);
  await page.settle();
  expect(page.all(node => node.type === 'button' || node.type === 'span')).toHaveLength(0);
  mock.readApi.mockResolvedValue({ favourite: true });
  page.unmount();
  page = mount(<FavouriteToggle id="c1" canWrite={false} />);
  await page.settle();
  expect(page.all(node => node.type === 'button')).toHaveLength(0);
  expect(page.all(node => node.type === 'span')).toHaveLength(1);
});
