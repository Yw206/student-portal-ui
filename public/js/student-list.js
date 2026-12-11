'use strict';

(() => {
    const tableBody = document.getElementById('student-list-rows');
    const rows = tableBody.querySelectorAll('[data-student-record]');
    if (rows.length === 0) return;

    const controls = document.getElementById('student-list-controls');
    const search = document.getElementById('student-list-search');
    const sort = document.getElementById('student-list-sort');
    const count = document.getElementById('student-list-count');
    const nameHeader = document.getElementById('student-list-name');
    const noMatches = document.getElementById('student-list-no-matches');
    const collator = new Intl.Collator(document.documentElement.lang, { sensitivity: 'base', numeric: true });

    const normalize = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const students = Array.from(rows, row => {
        const fields = Array.from(row.cells).slice(0, -1).map(cell => cell.textContent.trim());
        return { row, name: fields[0], searchText: normalize(fields.join(' ')) };
    });

    function sortStudents() {
        const direction = sort.value === 'descending' ? -1 : 1;
        students.sort((first, second) => direction * collator.compare(first.name, second.name));
        for (const student of students) tableBody.insertBefore(student.row, noMatches);
        nameHeader.setAttribute('aria-sort', sort.value);
    }

    function filterStudents() {
        const terms = normalize(search.value).trim().split(/\s+/).filter(Boolean);
        let visibleCount = 0;
        for (const student of students) {
            const matches = terms.every(term => student.searchText.includes(term));
            student.row.hidden = !matches;
            if (matches) visibleCount++;
        }
        noMatches.hidden = visibleCount !== 0;
        const recordLabel = students.length === 1 ? 'student' : 'students';
        count.textContent = `Showing ${visibleCount} of ${students.length} ${recordLabel}`;
    }

    sort.addEventListener('change', sortStudents);
    search.addEventListener('input', filterStudents);
    sortStudents();
    filterStudents();
    controls.hidden = false;
})();
