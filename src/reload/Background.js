import {reload} from '../chrome';

const eventSource = new EventSource('http://localhost:8081/reload/');

eventSource.addEventListener('compiled successfully', () => {
    reload();
});
