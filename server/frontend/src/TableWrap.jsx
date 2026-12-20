import { useLayoutEffect, useRef } from 'react'

/** Tablo sarmalayıcı: sütun başlıklarını hücrelere data-label olarak yazar.
 *  Telefonda tablo, her kaydı etiketli bir blok olarak gösterir (styles.css, "telefon" bölümü). */
export default function TableWrap({ children }) {
  const box = useRef(null)
  useLayoutEffect(() => {
    const heads = [...box.current.querySelectorAll('thead th')].map((th) => th.textContent)
    box.current.querySelectorAll('tbody tr').forEach((tr) =>
      [...tr.cells].forEach((td, i) => {
        td.dataset.label = heads[i] || ''
      })
    )
  })
  return (
    <div className="table-wrap" ref={box}>
      {children}
    </div>
  )
}
