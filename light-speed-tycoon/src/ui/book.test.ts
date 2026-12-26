import { describe, expect, it, vi } from 'vitest';
import { Book, holdAt, pageSize } from './book';

describe('holdAt', () => {
  it('knows the open iPhone Duo, with and without the browser bars', () => {
    for (const [width, height] of [[951, 585], [951, 620], [951, 669]] as const) expect(holdAt(width, height)).toBe('side');
    for (const [width, height] of [[669, 867], [669, 902], [669, 951]] as const) expect(holdAt(width, height)).toBe('upright');
  });

  it("knows it beside Safari's strip of tabs, and with a taller bar", () => {
    for (const [width, height] of [[867, 585], [867, 543], [951, 543]] as const) expect(holdAt(width, height)).toBe('side');
    for (const [width, height] of [[585, 867], [669, 825]] as const) expect(holdAt(width, height)).toBe('upright');
  });

  it('leaves every other screen as it is', () => {
    const others = [
      // The closed Duo, both ways, and half of the open one beside another app.
      [382, 618], [594, 406], [385, 609],
      // Phones, both ways.
      [390, 844], [844, 390], [932, 430], [740, 360],
      // Tablets and computers.
      [744, 1133], [768, 1024], [820, 1180], [1024, 768], [1024, 690], [1180, 820], [721, 800], [1100, 480], [1280, 640], [1440, 900],
    ] as const;
    for (const [width, height] of others) expect(holdAt(width, height)).toBeNull();
  });
});

describe('pageSize', () => {
  it('is half of the screen, also where the browser takes some of the other half', () => {
    expect(pageSize(951)).toBe(476);
    expect(pageSize(867)).toBe(476);
    expect(pageSize(1000)).toBe(500);
  });
});

describe('Book', () => {
  const open = () => {
    const book = new Book();
    book.resize(951, 585);
    return book;
  };

  it('has no pages on other screens', () => {
    const book = new Book();
    const close = vi.fn();
    book.resize(1440, 900);
    book.turnTo('bank', close);
    expect(book.page).toBeNull();
    expect(book.close()).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });

  it('shows one page at a time: the next one closes the last', () => {
    const book = open();
    const bank = vi.fn(() => book.leave('bank'));
    const crews = vi.fn(() => book.leave('crews'));
    book.turnTo('bank', bank);
    expect(book.page).toBe('bank');
    book.turnTo('crews', crews);
    expect(book.page).toBe('crews');
    expect(bank).toHaveBeenCalledTimes(1);
    expect(crews).not.toHaveBeenCalled();
  });

  it('closes the page that is open, and only that one', () => {
    const book = open();
    const close = vi.fn(() => book.leave('bank'));
    book.turnTo('bank', close);
    expect(book.close('crews')).toBe(false);
    book.leave('crews');
    expect(book.page).toBe('bank');
    expect(book.close('bank')).toBe(true);
    expect(book.page).toBeNull();
    expect(close).toHaveBeenCalledTimes(1);
    expect(book.close()).toBe(false);
  });

  it('keeps the page when the screen is turned, and drops it when it is folded', () => {
    const book = open();
    const close = vi.fn();
    book.turnTo('bank', close);
    book.resize(669, 867);
    expect(book.hold).toBe('upright');
    expect(book.page).toBe('bank');
    book.resize(382, 618);
    expect(book.hold).toBeNull();
    expect(book.page).toBeNull();
    // The window itself stays open: it goes back over the map.
    expect(close).not.toHaveBeenCalled();
  });

  it('stays as it is while a keyboard covers part of the screen', () => {
    const book = open();
    const close = vi.fn();
    book.turnTo('pricing', close);
    book.resize(951, 300, true);
    expect(book.hold).toBe('side');
    expect(book.page).toBe('pricing');
    // Turned while typing: that is another width.
    book.resize(669, 500, true);
    expect(book.hold).toBeNull();
  });

  it('asks before each change and tells after it, and not when nothing changed', () => {
    const book = open();
    const heard: string[] = [];
    book.before = () => heard.push(`before ${book.page}`);
    const stop = book.watch(() => heard.push(`after ${book.page}`));
    book.turnTo('bank', () => {});
    book.resize(951, 620);
    book.leave('bank');
    expect(heard).toEqual(['before null', 'after bank', 'before bank', 'after null']);
    stop();
    book.turnTo('bank', () => {});
    expect(heard).toHaveLength(5);
  });
});
