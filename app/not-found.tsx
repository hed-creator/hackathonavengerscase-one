import Link from "next/link";

export default function NotFound() {
  return (
    <main className="not-found-page">
      <div className="eyebrow">MK FAMILY · 404</div>
      <h1>Страница не найдена</h1>
      <p>Похоже, эта страница переехала или адрес указан неверно. Вернитесь на главную и продолжите выбор меню.</p>
      <Link className="button button-primary" href="/">На главную <span>↗</span></Link>
    </main>
  );
}
